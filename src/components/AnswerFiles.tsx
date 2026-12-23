import { useEffect, useState, type ReactNode } from "react";
import type { AnswerFile, AnswerZip } from "../files/answer";
import { buildFile, buildZip, unsupported } from "../files/build";
import { baseName, extension } from "../files/info";
import { cn } from "../utils/cn";
import { COPY_LABEL, useCopy } from "../utils/clipboard";
import { saveFile } from "../utils/download";
import { CheckIcon, CopyIcon, DownloadIcon } from "./icons";
import { Chip, CopyChip } from "./ui";

/** Mensagem pronta para usar em outro lugar: um toque no balão copia tudo. */
export function CopyBalloon({ text }: { text: string }) {
  const { state, copy } = useCopy();
  return (
    <div className="my-[9px] flex flex-col items-start">
      <div
        aria-label="Mensagem para copiar"
        role="group"
        // arrastar para selecionar um trecho não conta como toque
        onClick={() => !window.getSelection()?.toString() && void copy(text)}
        className={cn("w-fit max-w-full cursor-pointer whitespace-pre-wrap rounded-[16px] border bg-[#252527] px-[13px] py-[11px] text-[13.5px] leading-[19px] text-[#ececee] transition active:scale-[.99] [overflow-wrap:anywhere]", state === "ok" ? "border-[#3dbf6b]/50" : "border-white/[0.1]")}
      >
        {text}
      </div>
      <button type="button" onClick={() => void copy(text)} className="flex h-[26px] items-center gap-[5px] px-[6px] text-[11px] text-[#a9a9ae] transition hover:text-white active:scale-95">
        {state === "ok" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
        <span role="status">{state === "idle" ? "Toque para copiar" : COPY_LABEL[state]}</span>
      </button>
    </div>
  );
}

export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="my-[9px]">
      <div className="mb-[5px] flex items-center justify-between">
        <span className="font-mono text-[10px] text-[#86868b]">{lang}</span>
        <CopyChip text={() => code} />
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function Row({ name, note, build, onNotice, waiting = false, blocked, children }: { name: string; note: string; build: () => Promise<Blob>; onNotice: (m: string) => void; waiting?: boolean; blocked?: string | null; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const download = async () => {
    setBusy(true);
    setError("");
    try {
      onNotice(await saveFile(await build(), baseName(name)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível gerar o arquivo");
    }
    setBusy(false);
  };
  const problem = blocked || error;
  return (
    <div role="group" aria-label={`Arquivo ${name}`} className="my-[7px] rounded-[10px] border border-white/[0.12] bg-black/25 p-[8px]">
      <div className="flex items-center gap-[9px]">
        <span aria-hidden="true" className="flex h-[30px] min-w-[36px] shrink-0 items-center justify-center rounded-[7px] border border-white/[0.12] bg-white/[0.06] px-[5px] text-[9.5px] font-semibold uppercase text-[#cfd5cc]">
          {extension(name).slice(0, 4) || "arq"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium leading-[16px] text-[#f1f1f3]">{name}</span>
          <span className="block truncate text-[10.5px] leading-[14px] text-[#86868b]">{note}</span>
        </span>
        <Chip label={`Baixar ${name}`} icon={<DownloadIcon size={11} />} disabled={busy || waiting || !!blocked} onClick={() => void download()}>
          {busy ? "Gerando…" : "Baixar"}
        </Chip>
      </div>
      {problem && (
        <p role="alert" className="mt-[6px] text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
          {problem}
        </p>
      )}
      {children}
    </div>
  );
}

/** Miniatura do desenho. Em <img>, um SVG não executa scripts nem acessa a rede. */
function Drawing({ name, content }: { name: string; content: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let alive = true;
    let made = "";
    buildFile(name, content).then(
      (blob) => alive && setUrl((made = URL.createObjectURL(blob))),
      () => alive && setUrl("")
    );
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [name, content]);
  return url ? <img src={url} alt={name} className="mt-[8px] max-h-[280px] w-full rounded-[8px] bg-white object-contain" /> : null;
}

const LABEL: Record<string, string> = { pdf: "Documento PDF", docx: "Documento Word", xlsx: "Planilha Excel", csv: "Planilha CSV", html: "Página web", svg: "Imagem vetorial", png: "Imagem PNG", jpg: "Imagem JPG", jpeg: "Imagem JPG", webp: "Imagem WebP" };

export function FileRow({ name, content, incomplete = false, pending = false, compact = false, onNotice }: { name: string; content: string; /** O bloco foi cortado antes do fim. */ incomplete?: boolean; pending?: boolean; /** Sem ver o conteúdo, que já aparece em outro lugar. */ compact?: boolean; onNotice: (m: string) => void }) {
  const ext = extension(name);
  const label = LABEL[ext] ?? "Arquivo de texto";
  const problem = pending || incomplete ? null : unsupported(name);
  const waiting = pending && incomplete;
  return (
    <Row
      name={name}
      note={waiting ? "Escrevendo…" : label}
      build={() => buildFile(name, content)}
      onNotice={onNotice}
      waiting={waiting}
      blocked={waiting ? null : incomplete ? "Arquivo incompleto: a resposta foi cortada. Toque em Continuar ou aumente o max_tokens da IA." : problem}
    >
      {!incomplete && !problem && /^(svg|png|jpe?g|webp)$/.test(ext) && <Drawing name={name} content={content} />}
      {!compact && (
        <details className="mt-[7px]">
          <summary className="cursor-pointer text-[10.5px] text-[#a9a9ae]">Ver conteúdo</summary>
          <div className="mt-[6px] flex justify-end">
            <CopyChip text={() => content} />
          </div>
          <pre className="mt-[5px] max-h-[260px] overflow-auto">
            <code>{content}</code>
          </pre>
        </details>
      )}
    </Row>
  );
}

/** O que fica depois do texto: arquivos do card de preview e os pacotes .zip. */
export function AnswerFiles({ files, zips, onNotice }: { files: AnswerFile[]; zips: AnswerZip[]; onNotice: (m: string) => void }) {
  return (
    <>
      {files.filter((f) => f.web).map((f) => <FileRow key={f.name} name={f.name} content={f.content} compact onNotice={onNotice} />)}
      {zips.map((z) => (
        <Row key={z.name} name={z.name} note={`${z.files.length} ${z.files.length === 1 ? "arquivo" : "arquivos"}`} build={() => buildZip(z.files)} onNotice={onNotice} />
      ))}
    </>
  );
}
