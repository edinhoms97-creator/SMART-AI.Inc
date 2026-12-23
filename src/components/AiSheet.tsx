import { useState } from "react";
import { ADAPTER_NAME, autoName, createModel, createProvider, flattenProviders, listModels, missingField, normalizeProvider } from "../ai/catalog";
import { isInsecureRemote } from "../ai/http";
import { needsKey, OPENAI_PRESETS, type ModelList } from "../ai/openai";
import { SLOTS } from "../ai/slots";
import { tierBlock, tierInfo, tierOf } from "../ai/tier";
import type { AdapterId, AiConfig, ModelConfig, Provider, Tier } from "../ai/types";
import { move, patchItem, remove, upsert } from "../state/settings";
import { errorText, type AiSystem } from "../state/useAiSystem";
import { cn } from "../utils/cn";
import { StatusLine } from "./AiQueue";
import { ArrowDownIcon, ArrowUpIcon, CheckCircleIcon, CheckIcon, PencilIcon, PlusIcon, SpinnerIcon, TrashIcon } from "./icons";
import { ACTION, Chip, Field, IconAction, PrimaryButton, Sheet, TierBadge, Toggle } from "./ui";

const ADAPTERS: AdapterId[] = ["gemini", "openai", "ollama"];
const KEY_HINT: Record<string, string> = {
  OpenRouter: "Crie em openrouter.ai/settings/keys",
  Groq: "Crie em console.groq.com/keys",
  OpenAI: "Crie em platform.openai.com/api-keys",
  Arena: "Crie em platform.arena.ai/dashboard/keys",
};
const SUGGESTIONS_MAX = 60;
const HINT = "text-[10.5px] leading-[14px] text-[#7e7e83]";
const LINK = "text-[11px] text-[#bcbcc1] underline underline-offset-2 disabled:opacity-50";

/** Um modelo da chave: ligar, ordenar, capacidades e permissão de uso pago. */
function ModelRow({ ai, index, total, system, onChange, onMove, onRemove }: { ai: AiConfig; index: number; total: number; system: AiSystem; onChange: (p: Partial<ModelConfig>) => void; onMove: (step: -1 | 1) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const status = system.statusOf(ai);
  const tier = tierOf(ai);
  const { freeOnly } = system.settings;
  const testing = status?.status === "testing";
  return (
    <li aria-label={ai.model} className="py-[9px]">
      <div className="flex items-center gap-[6px]">
        <span className={cn("min-w-0 flex-1 text-[12px] leading-[15px] [overflow-wrap:anywhere]", ai.enabled ? "text-[#f1f1f3]" : "text-[#7e7e83]")}>{ai.model}</span>
        <TierBadge tier={tier} />
        <Toggle checked={ai.enabled} onChange={(enabled) => onChange({ enabled })} label={`Usar ${ai.model}`} />
      </div>
      <div className="mt-[6px] flex items-center gap-[3px]">
        <span className={cn(HINT, "min-w-0 flex-1", !ai.caps.length && "text-[#d99a86]")}>{SLOTS.filter((s) => ai.caps.includes(s.id)).map((s) => s.short).join(" · ") || "Marque uma capacidade"}</span>
        <IconAction label={`Subir ${ai.model}`} disabled={!index} onClick={() => onMove(-1)}>
          <ArrowUpIcon size={13} />
        </IconAction>
        <IconAction label={`Descer ${ai.model}`} disabled={index === total - 1} onClick={() => onMove(1)}>
          <ArrowDownIcon size={13} />
        </IconAction>
        <IconAction label={`Capacidades de ${ai.model}`} onClick={() => setOpen((v) => !v)}>
          <PencilIcon size={13} />
        </IconAction>
        <IconAction label={`Remover ${ai.model}`} onClick={onRemove}>
          <TrashIcon size={13} />
        </IconAction>
      </div>
      {open && (
        <div className="mt-[8px]">
          <div role="group" aria-label="Capacidades" className="flex flex-wrap gap-[6px]">
            {SLOTS.map((s) => {
              const on = ai.caps.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => onChange({ caps: on ? ai.caps.filter((c) => c !== s.id) : [...ai.caps, s.id] })}
                  className={cn("flex h-[24px] items-center gap-[5px] rounded-[8px] border px-[8px] text-[11px] transition active:scale-95", on ? "border-white/30 bg-white/15 text-white" : "border-white/[0.12] bg-white/[0.05] text-[#a9a9ae]")}
                >
                  <span className={cn("flex h-[11px] w-[11px] items-center justify-center rounded-[3px] border", on ? "border-white/60" : "border-white/30")}>{on && <CheckIcon size={9} />}</span>
                  {s.name}
                </button>
              );
            })}
          </div>
          <p className={cn(HINT, "mt-[6px]")}>Sugeridas pelo nome do modelo. Marque só o que ele faz.</p>
          <button type="button" onClick={() => void system.test(ai)} disabled={!!missingField(ai) || !!tierBlock(ai, freeOnly) || testing} className={cn(LINK, "mt-[6px]")}>
            {testing ? "Testando…" : "Testar só este modelo"}
          </button>
        </div>
      )}
      {tier === "paid" && (
        <div className="mt-[8px] flex items-center justify-between gap-3">
          <p className={HINT}>{freeOnly ? "Bloqueado: “Apenas modelos Free” está ligado" : ai.allowPaid ? "Pode gerar cobrança na sua conta" : "Pago: não será chamado sem permissão"}</p>
          <Chip active={ai.allowPaid} disabled={freeOnly} label={`Permitir Pagos: ${ai.model}`} onClick={() => onChange({ allowPaid: !ai.allowPaid })}>
            {ai.allowPaid ? "Pago permitido" : "Permitir Pagos"}
          </Chip>
        </div>
      )}
      <div className="mt-[4px] empty:hidden">
        <StatusLine status={status} />
      </div>
    </li>
  );
}

/** Acrescenta modelos: digitação livre, com a lista do provedor como sugestão. */
function AddModel({ models, tier, added, onAdd }: { models: string[] | null; tier: (model: string) => Tier; added: string[]; onAdd: (model: string) => void }) {
  const [text, setText] = useState("");
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (models ?? []).filter((m) => !added.includes(m) && words.every((w) => m.toLowerCase().includes(w)));
  const id = text.trim();
  const add = (model: string) => {
    onAdd(model);
    setText("");
  };
  return (
    <div>
      <div className="flex items-end gap-[6px]">
        <div className="min-w-0 flex-1">
          <Field label="Adicionar modelo (ID)" value={text} placeholder="Digite o ID ou busque a lista" onChange={(e) => setText(e.target.value)} />
        </div>
        <button type="button" aria-label="Adicionar modelo" disabled={!id || added.includes(id)} onClick={() => add(id)} className={cn(ACTION, "h-[36px] w-[40px] shrink-0")}>
          <PlusIcon size={14} />
        </button>
      </div>
      {found.length > 0 && (
        <ul aria-label="Modelos disponíveis" className="no-scrollbar mt-1 max-h-[160px] overflow-y-auto rounded-[8px] border border-white/[0.1] bg-[#232325]">
          {found.slice(0, SUGGESTIONS_MAX).map((m) => (
            <li key={m} className="border-b border-white/[0.06] last:border-0">
              <button type="button" onClick={() => add(m)} className="flex w-full items-center gap-2 px-[10px] py-[8px] text-left text-[12px] leading-[15px] text-[#bcbcc1]">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m}</span>
                <TierBadge tier={tier(m)} />
                <PlusIcon size={11} className="shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Edita uma chave e os seus modelos, ou cria uma nova quando `provider` não existe. */
export function AiSheet({ provider, activate, system, onClose }: { provider?: Provider; /** Já abre ligada (primeiro uso). */ activate?: boolean; system: AiSystem; onClose: () => void }) {
  const [draft, setDraft] = useState<Provider>(() => (provider ? { ...provider, enabled: activate || provider.enabled } : createProvider("openai")));
  // texto livre enquanto digita; o limite só é aplicado ao sair do campo
  const [timeout, setTimeoutText] = useState(String(draft.timeoutS));
  const [showKey, setShowKey] = useState(false);
  const [list, setList] = useState<Partial<ModelList> & { loading?: boolean; error?: string }>({});
  const [freeList, setFreeList] = useState(system.settings.freeOnly);

  const patch = (p: Partial<Provider>) => setDraft((d) => ({ ...d, ...p }));
  const setModels = (fn: (l: ModelConfig[]) => ModelConfig[]) => setDraft((d) => ({ ...d, models: fn(d.models) }));
  /** Outro servidor: os modelos, a cobrança e as permissões não valem para ele. */
  const setServer = (adapter: AdapterId, baseUrl?: string) => {
    const fresh = createProvider(adapter, baseUrl === undefined ? {} : { baseUrl });
    setList({});
    setTimeoutText(String(fresh.timeoutS));
    // acompanha o provedor até o usuário escrever um nome
    setDraft((d) => ({ ...fresh, id: d.id, enabled: d.enabled, name: !d.name || d.name === autoName({ ...d, model: "" }) ? fresh.name : d.name }));
  };
  const editUrl = (baseUrl: string) => {
    setList({});
    setDraft((d) => ({
      ...d,
      baseUrl,
      billing: undefined,
      name: !d.name || d.name === autoName({ ...d, model: "" }) ? autoName({ ...d, baseUrl, model: "" }) : d.name,
      models: d.models.map((m) => ({ ...m, allowPaid: false })),
    }));
  };
  const current = () => normalizeProvider({ ...draft, timeoutS: Number(timeout) });

  const fetchModels = async () => {
    setList({ loading: true });
    try {
      const r = await listModels(current());
      setList({ ...r, error: r.models.length ? "" : "O provedor não listou modelos. Digite o ID." });
    } catch (e) {
      setList({ error: errorText(e) });
    }
  };
  const add = (model: string) => setModels((l) => [...l, createModel(draft, model, list.caps?.[model] ? { caps: list.caps[model] } : {})]);

  const save = () => {
    system.update((s) => ({ providers: upsert(s.providers, current()) }));
    onClose();
  };

  const rows = flattenProviders([{ ...current(), enabled: true }], null);
  const missing = missingField({ ...draft, model: draft.models.some((m) => m.enabled) ? "ok" : "" });
  const canList = !!draft.baseUrl.trim() && missing !== "Falta a API key";
  const preset = OPENAI_PRESETS.find((p) => p.baseUrl === draft.baseUrl);
  const billed = rows.find((a) => !tierInfo(a).fixed);
  const listed = list.models && freeList ? list.models.filter((model) => tierOf({ ...draft, model }) === "free") : list.models;
  const testing = rows.some((a) => system.statusOf(a)?.status === "testing");
  const usable = rows.some((a) => a.enabled && !missingField(a) && !tierBlock(a, system.settings.freeOnly));

  return (
    <Sheet title={provider ? "Editar IA" : "Adicionar IA"} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <span className="text-[11px] text-[#8d8d92]">Tipo</span>
          <div className="mt-[5px] flex flex-wrap gap-[6px]">
            {ADAPTERS.map((a) => (
              <Chip key={a} active={draft.adapter === a} onClick={() => draft.adapter !== a && setServer(a)}>
                {ADAPTER_NAME[a]}
              </Chip>
            ))}
          </div>
        </div>
        {draft.adapter === "openai" && (
          <div>
            <span className="text-[11px] text-[#8d8d92]">Provedor</span>
            <div className="mt-[5px] flex flex-wrap gap-[6px]">
              {OPENAI_PRESETS.map((p) => (
                <Chip key={p.label} active={p === preset} onClick={() => p !== preset && setServer("openai", p.baseUrl)}>
                  {p.label}
                </Chip>
              ))}
              <Chip active={!preset} onClick={() => preset && setServer("openai", "")}>
                Outro
              </Chip>
            </div>
          </div>
        )}

        <Field label="Nome de exibição" value={draft.name} placeholder={autoName({ ...draft, model: "" })} onChange={(e) => patch({ name: e.target.value })} />
        <Field
          label="Base URL"
          inputMode="url"
          value={draft.baseUrl}
          placeholder={draft.adapter === "ollama" ? "http://192.168.0.10:11434" : "https://…/v1"}
          onChange={(e) => editUrl(e.target.value)}
          hint={
            draft.adapter === "ollama"
              ? "No celular, 127.0.0.1 é o próprio aparelho. Para usar o PC, informe o IP dele na rede e inicie o Ollama com OLLAMA_HOST=0.0.0.0."
              : isInsecureRemote(draft.baseUrl)
                ? "Atenção: HTTP sem criptografia. A chave e as mensagens podem ser lidas no caminho."
                : undefined
          }
        />
        {draft.adapter !== "ollama" && (
          <div>
            <Field
              label="API key"
              type={showKey ? "text" : "password"}
              value={draft.apiKey}
              placeholder={draft.adapter === "gemini" ? "Crie em aistudio.google.com/apikey" : preset ? KEY_HINT[preset.label] : needsKey(draft.baseUrl) ? "Obrigatória" : "Opcional em servidores locais"}
              onChange={(e) => patch({ apiKey: e.target.value })}
              hint="Fica salva somente neste aparelho, sem criptografia, e é enviada apenas à Base URL acima."
            />
            <button type="button" onClick={() => setShowKey((v) => !v)} className="mt-1 text-[11px] text-[#bcbcc1] underline underline-offset-2">
              {showKey ? "Ocultar chave" : "Mostrar chave"}
            </button>
          </div>
        )}

        <div className="rounded-[8px] border border-white/[0.1] px-[10px] py-[9px]">
          <div className="text-[13px] text-[#f1f1f3]">Modelos desta chave</div>
          <p className={cn(HINT, "mt-[2px]")}>Se o 1º atingir a cota ou falhar, o próximo desta chave responde. Só depois vem a próxima chave.</p>
          {rows.length > 0 && (
            <ul aria-label="Modelos desta chave" className="mt-[4px] divide-y divide-white/[0.08]">
              {rows.map((ai, i) => (
                <ModelRow
                  key={ai.id}
                  ai={ai}
                  index={i}
                  total={rows.length}
                  system={system}
                  onChange={(p) => setModels((l) => patchItem(l, ai.id, p))}
                  onMove={(step) => setModels((l) => move(l, i, step))}
                  onRemove={() => setModels((l) => remove(l, ai.id))}
                />
              ))}
            </ul>
          )}
          <div className={cn(rows.length ? "border-t border-white/[0.08] pt-[8px]" : "mt-[8px]")}>
            <AddModel models={listed ?? null} tier={(model) => tierOf({ ...draft, model })} added={draft.models.map((m) => m.model)} onAdd={add} />
          </div>
          <div className="mt-[6px] flex flex-wrap gap-x-3">
            <button type="button" onClick={() => void fetchModels()} disabled={!canList || list.loading} className={LINK}>
              {list.loading ? "Buscando…" : listed && list.models?.length ? `${listed.length} ${listed.length === 1 ? "modelo encontrado" : "modelos encontrados"} · atualizar` : "Buscar modelos disponíveis"}
            </button>
            {!!list.models?.length && (
              <button type="button" onClick={() => setFreeList((v) => !v)} className={LINK}>
                {freeList ? "Mostrar todos" : "Mostrar só Free"}
              </button>
            )}
          </div>
          {list.error && (
            <p role="alert" className="mt-1 text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
              {list.error}
            </p>
          )}
          {preset?.label === "OpenRouter" && <p className={cn(HINT, "mt-1")}>openrouter/free escolhe um modelo gratuito disponível. A cota diária dos gratuitos é uma só para todos os “:free”.</p>}
          {draft.models.some((m) => m.model === "arena-auto") && <p className={cn(HINT, "mt-1")}>arena-auto é voltado a código e não informa qual modelo respondeu.</p>}
        </div>

        {billed && (
          <div className="rounded-[8px] border border-white/[0.1] px-[10px] py-[9px]">
            <div className="flex items-center gap-[8px]">
              <span className="flex-1 text-[13px] text-[#f1f1f3]">Cobrança da chave</span>
              {(["free", "paid"] as const).map((t) => (
                <Chip key={t} active={tierOf(billed) === t} label={`Chave ${t === "free" ? "Free" : "Paga"}`} onClick={() => setDraft((d) => ({ ...d, billing: t, models: d.models.map((m) => ({ ...m, allowPaid: false })) }))}>
                  {t === "free" ? "Free" : "Pago"}
                </Chip>
              ))}
            </div>
            <p className={cn(HINT, "mt-[4px]")}>{tierInfo(billed).reason}</p>
          </div>
        )}

        <Field label="Timeout (segundos)" inputMode="numeric" value={timeout} onBlur={() => setTimeoutText(String(current().timeoutS))} onChange={(e) => setTimeoutText(e.target.value.replace(/\D/g, ""))} hint={draft.adapter === "ollama" ? "Sem receber dados. Mínimo de 90 no Ollama." : "Sem receber dados. Recomendado: 30 a 45."} />

        <div className="flex items-center justify-between">
          <span className="text-[13px] text-[#f1f1f3]">Ativa na fila</span>
          <Toggle checked={draft.enabled} onChange={(enabled) => patch({ enabled })} label="Ativa na fila" />
        </div>

        <button
          type="button"
          onClick={() => void system.testKey(current())}
          disabled={!usable || testing}
          className="flex h-[34px] w-full items-center justify-center gap-[6px] rounded-[8px] border border-white/[0.1] bg-[#232325] text-[12px] text-[#d6d6d9] transition active:scale-[.98] disabled:opacity-60"
        >
          {testing ? <SpinnerIcon size={13} /> : <CheckCircleIcon size={13} />}
          {testing ? "Testando…" : "Testar conexão"}
        </button>

        <PrimaryButton onClick={save}>Salvar</PrimaryButton>
        {missing && <p className="text-center text-[10.5px] leading-[14px] text-[#e8c786]">{missing}: a IA fica fora da fila até completar.</p>}
        {!missing && !usable && <p className="text-center text-[10.5px] leading-[14px] text-[#e8c786]">Todos os modelos ligados são pagos e não foram liberados.</p>}
      </div>
    </Sheet>
  );
}
