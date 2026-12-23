import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { cn } from "../utils/cn";
import { COPY_LABEL, useCopy } from "../utils/clipboard";
import { readJson, removeKey, writeJson } from "../utils/storage";
import { buildPage } from "../web/build";
import { arenaPackage, buildMapping, mappingMarkdown, type Mapping, type RawMeasure } from "../web/mapping";
import type { WebProject } from "../web/project";
import { CheckIcon, CloseIcon, CopyIcon, DesktopIcon, ExpandIcon, PhoneIcon } from "./icons";
import { Chip, useEscape } from "./ui";

type Device = "mobile" | "desktop";
const SCREEN: Record<Device, { w: number; h: number }> = { mobile: { w: 390, h: 844 }, desktop: { w: 1280, h: 800 } };
const CARD_HEIGHT: Record<Device, number> = { mobile: 380, desktop: 200 };
const START_TIMEOUT_MS = 9000;
const RESIZE_SETTLE_MS = 350;

type FrameEvent = { type: "pronto" } | { type: "erro"; message: string } | { type: "bloqueado"; url: string } | { type: "medida"; data: RawMeasure };

/** Só aceita mensagens do próprio iframe. */
function listen(frame: () => HTMLIFrameElement | null, on: (e: FrameEvent) => void) {
  const handler = (e: MessageEvent) => {
    const source = frame()?.contentWindow;
    if (source && e.source === source && e.data?.preview === true) on(e.data as FrameEvent);
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}

/** Abaixo desta versão a ponte nativa do Capacitor fica visível dentro de iframes: o código gerado não pode rodar. */
const chrome = Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? 0);
const UNSAFE_WEBVIEW = Capacitor.isNativePlatform() && chrome < 89;

/** Renderiza a página fora da vista, nas larguras de celular e de computador, e devolve as medidas. */
function measure(html: string, signal: AbortSignal): Promise<[RawMeasure, RawMeasure]> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    const size = (d: Device) => Object.assign(frame.style, { width: `${SCREEN[d].w}px`, height: `${SCREEN[d].h}px` });
    let mobile: RawMeasure | null = null;
    let failure = "";
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      stop();
      frame.remove();
      fn();
    };
    const ask = () => frame.contentWindow?.postMessage({ type: "medir" }, "*");
    const stop = listen(
      () => frame,
      (e) => {
        if (e.type === "erro") failure ||= e.message;
        else if (e.type === "pronto") ask();
        else if (e.type === "medida") {
          if (!mobile) {
            mobile = e.data;
            size("desktop");
            setTimeout(ask, RESIZE_SETTLE_MS);
            return;
          }
          const first = mobile;
          // só o body e a raiz: a página falhou antes de desenhar
          finish(() => (e.data.nodes.length <= 2 && failure ? reject(new Error(failure)) : resolve([first, e.data])));
        }
      }
    );
    const timer = setTimeout(() => finish(() => reject(new Error(failure || "a página não terminou de carregar"))), START_TIMEOUT_MS);
    signal.addEventListener("abort", () => finish(() => reject(new Error("cancelada"))), { once: true });
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    size("mobile");
    Object.assign(frame.style, { position: "fixed", top: "0", left: "0", border: "0", opacity: "0", pointerEvents: "none", zIndex: "-1" });
    frame.srcdoc = html;
    document.body.append(frame);
  });
}

function useSize(ref: RefObject<HTMLElement | null>) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current!;
    const read = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

function useSeen(ref: RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, [ref]);
  return seen;
}

/** Código montado para o iframe, com a escolha de liberar ou não a rede. */
function usePage(project: WebProject) {
  const [external, setExternal] = useState(false);
  const page = useMemo(() => {
    try {
      return { html: buildPage(project, external), error: "" };
    } catch (e) {
      return { html: "", error: `Erro no código: ${e instanceof Error ? e.message : e}` };
    }
  }, [project, external]);
  return { ...page, external, allowExternal: () => setExternal(true) };
}

/** Página em um iframe isolado, encolhida para caber sem perder a largura real do dispositivo. */
function Frame({ id, page, device, boxHeight, onReady }: { id: string; page: ReturnType<typeof usePage>; device: Device; /** Sem valor, ocupa a altura disponível. */ boxHeight?: number; onReady?: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLIFrameElement>(null);
  const { w, h } = useSize(boxRef);
  const seen = useSeen(boxRef);
  // marca o início e só apaga quando a página responde: um laço infinito não trava o app de novo ao reabrir
  const key = `assistente-ia/preview/${id}`;
  const [crashed, setCrashed] = useState(() => readJson(key) === true);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<string[]>([]);
  const running = seen && !!page.html && !crashed && !UNSAFE_WEBVIEW;
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    if (!running) return;
    setError("");
    setBlocked([]);
    writeJson(key, true);
    const timer = window.setTimeout(() => setCrashed(true), START_TIMEOUT_MS);
    const settle = () => {
      window.clearTimeout(timer);
      removeKey(key);
    };
    const stop = listen(
      () => ref.current,
      (e) => {
        if (e.type === "erro") setError(e.message);
        else if (e.type === "bloqueado") setBlocked((l) => (l.includes(e.url) ? l : [...l, e.url]));
        else if (e.type === "pronto") {
          settle();
          ready.current?.();
        }
      }
    );
    return () => {
      settle();
      stop();
    };
  }, [running, page.html, key]);

  // no celular, a largura do próprio aparelho já é a real
  const width = device === "mobile" && w > 0 && w <= 430 && !boxHeight ? w : SCREEN[device].w;
  const scale = w ? Math.min(1, w / width) : 1;
  const height = scale === 1 && h > SCREEN[device].h && w > width ? SCREEN[device].h : h / scale;
  const problem = page.error || (UNSAFE_WEBVIEW ? "Atualize o Android System WebView para usar o preview com segurança." : error);

  return (
    <div className="flex h-full flex-col">
      {problem && (
        <p role="alert" className="mb-[6px] shrink-0 text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
          {problem}
        </p>
      )}
      <div ref={boxRef} style={{ height: boxHeight }} className={cn("relative min-h-0 overflow-hidden rounded-[8px] border border-white/[0.1] bg-white", boxHeight ? "shrink-0" : "flex-1")}>
        {running && w > 0 && (
          <iframe
            ref={ref}
            key={page.html}
            title="Preview"
            // sem allow-same-origin: o código gerado não alcança chaves, conversas nem a ponte nativa
            sandbox="allow-scripts allow-forms"
            srcDoc={page.html}
            className="absolute top-0 border-0 bg-white"
            style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left", left: Math.max(0, (w - width * scale) / 2) }}
          />
        )}
        {crashed && (
          <div className="absolute inset-0 flex flex-col items-center gap-2 bg-[#1b1b1d] px-4 pt-10 text-center text-[11px] leading-[15px] text-[#e8c786]">
            A última execução não terminou de carregar.
            <Chip onClick={() => setCrashed(false)}>Executar de novo</Chip>
          </div>
        )}
      </div>
      {blocked.length > 0 && !page.external && (
        <div className="mt-[6px] flex shrink-0 items-center gap-2 text-[10.5px] leading-[14px] text-[#e8c786]">
          <span className="min-w-0 flex-1">{blocked.length === 1 ? "1 recurso da internet bloqueado" : `${blocked.length} recursos da internet bloqueados`}</span>
          <Chip onClick={page.allowExternal}>Permitir</Chip>
        </div>
      )}
    </div>
  );
}

function DeviceButtons({ device, onChange }: { device: Device; onChange: (d: Device) => void }) {
  const options: [Device, string, ReactNode][] = [
    ["mobile", "Ver em mobile", <PhoneIcon key="m" size={12} />],
    ["desktop", "Ver em desktop", <DesktopIcon key="d" size={12} />],
  ];
  return options.map(([id, label, icon]) => (
    <Chip key={id} label={label} active={device === id} onClick={() => onChange(id)}>
      {icon}
    </Chip>
  ));
}

function CopyChip({ text, label = "Copiar", disabled }: { text: () => string; label?: string; disabled?: boolean }) {
  const { state, copy } = useCopy();
  return (
    <Chip icon={state === "ok" ? <CheckIcon size={11} /> : <CopyIcon size={11} />} disabled={disabled} onClick={() => void copy(text())}>
      {state === "idle" ? label : COPY_LABEL[state]}
    </Chip>
  );
}

const CODE = "no-scrollbar max-h-[320px] overflow-auto rounded-[8px] border border-white/[0.1] bg-black/40 p-[10px] font-mono text-[10px] leading-[15px] text-[#cfd5cc]";

/** Interface gerada pela IA: preview isolado, código e mapeamento, com o pacote de clonagem para o Arena. */
export function WebCard({ id, project, onExpand }: { id: string; project: WebProject; onExpand: () => void }) {
  const [tab, setTab] = useState<"preview" | "codigo" | "mapa">("preview");
  const [device, setDevice] = useState<Device>("mobile");
  const [fileName, setFileName] = useState(project.files[0].name);
  const [format, setFormat] = useState<"md" | "json">("md");
  const [mapping, setMapping] = useState<{ data: Mapping | null; error: string } | null>(null);
  const page = usePage(project);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const runMeasure = () => {
    pending.current?.abort();
    const ctl = (pending.current = new AbortController());
    measure(page.html, ctl.signal)
      .then(([mobile, desktop]) => ({ data: buildMapping(project.kind, mobile, desktop), error: "" }))
      .catch((e) => ({ data: null, error: e instanceof Error ? e.message : String(e) }))
      .then((r) => !ctl.signal.aborted && setMapping(r));
  };

  const file = project.files.find((f) => f.name === fileName) ?? project.files[0];
  const text = mapping?.data ? (format === "json" ? JSON.stringify(mapping.data, null, 2) : mappingMarkdown(mapping.data)) : "";
  const tabs = [
    ["preview", "Preview"],
    ["codigo", "Código"],
    ["mapa", "Mapeamento"],
  ] as const;

  return (
    <section aria-label="Preview da interface" className="my-[9px] rounded-[10px] border border-white/[0.12] bg-black/25 p-[8px]">
      <div role="tablist" className="flex rounded-[8px] bg-white/[0.06] p-[2px]">
        {tabs.map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("h-[24px] flex-1 rounded-[6px] text-[11px] transition", tab === t ? "bg-white/15 font-medium text-white" : "text-[#a5a5aa]")}>
            {label}
          </button>
        ))}
      </div>

      {/* escondido, e não desmontado: trocar de aba não reinicia a página */}
      <div role="tabpanel" aria-label="Preview" className={cn("mt-[8px]", tab !== "preview" && "hidden")}>
        <div className="mb-[6px] flex gap-[6px]">
          <DeviceButtons device={device} onChange={setDevice} />
          <div className="ml-auto">
            <Chip icon={<ExpandIcon size={11} />} onClick={onExpand}>
              Expandir
            </Chip>
          </div>
        </div>
        <Frame id={id} page={page} device={device} boxHeight={CARD_HEIGHT[device]} onReady={runMeasure} />
      </div>

      {tab === "codigo" && (
        <div role="tabpanel" aria-label="Código" className="mt-[8px]">
          <div className="mb-[6px] flex flex-wrap items-center gap-[6px]">
            {project.files.map((f) => (
              <Chip key={f.name} active={f === file} onClick={() => setFileName(f.name)}>
                {f.name}
              </Chip>
            ))}
            <div className="ml-auto">
              <CopyChip key={file.name} text={() => file.code} />
            </div>
          </div>
          <pre className={CODE}>{file.code}</pre>
        </div>
      )}

      {tab === "mapa" && (
        <div role="tabpanel" aria-label="Mapeamento" className="mt-[8px]">
          {mapping?.data ? (
            <>
              <div className="mb-[6px] flex items-center gap-[6px]">
                <Chip active={format === "md"} onClick={() => setFormat("md")}>
                  Markdown
                </Chip>
                <Chip active={format === "json"} onClick={() => setFormat("json")}>
                  JSON
                </Chip>
                <div className="ml-auto">
                  <CopyChip key={format} text={() => text} />
                </div>
              </div>
              <pre className={CODE}>{text}</pre>
            </>
          ) : (
            <p className="py-2 text-[11px] leading-[15px] text-[#a9a9ae] [overflow-wrap:anywhere]">
              {mapping?.error || page.error ? `Não foi possível medir a página: ${mapping?.error || page.error}` : "Medindo a página…"}
            </p>
          )}
        </div>
      )}

      <div className="mt-[8px] flex">
        <CopyChip label="Copiar Pacote p/ Arena" disabled={!mapping && !page.error} text={() => arenaPackage(project, mapping?.data ?? null, mapping?.error || page.error)} />
      </div>
    </section>
  );
}

/** Preview em tela cheia, por cima de todo o app. */
export function PreviewFullscreen({ id, project, onClose }: { id: string; project: WebProject; onClose: () => void }) {
  const [device, setDevice] = useState<Device>(() => (window.innerWidth < 640 ? "mobile" : "desktop"));
  const page = usePage(project);
  useEscape(onClose);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Preview em tela cheia" className="fixed inset-0 z-[100] flex flex-col bg-[#121213] px-2 pb-[calc(8px+env(safe-area-inset-bottom))] pt-[calc(8px+env(safe-area-inset-top))] text-white">
      <div className="mb-2 flex h-[34px] shrink-0 items-center gap-[6px]">
        <DeviceButtons device={device} onChange={setDevice} />
        <span className="min-w-0 flex-1 truncate text-center text-[11px] text-[#86868b]">{SCREEN[device].w} px</span>
        <button type="button" aria-label="Fechar preview" onClick={onClose} className="flex h-[34px] w-[44px] items-center justify-center rounded-full border border-white/[0.1] bg-[#1f1f21]">
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <Frame id={`${id}-cheia`} page={page} device={device} />
      </div>
    </div>,
    document.body
  );
}
