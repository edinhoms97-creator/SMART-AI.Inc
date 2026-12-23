import { useState } from "react";
import { ADAPTER_NAME, autoName, createAi, listModels, missingField, normalizeAi } from "../ai/catalog";
import { suggestGeminiModel } from "../ai/gemini";
import { isInsecureRemote } from "../ai/http";
import { looksLikeImageModel } from "../ai/images";
import { needsKey, OPENAI_PRESETS } from "../ai/openai";
import { tierBlock, tierInfo, tierOf } from "../ai/tier";
import type { AdapterId, AiConfig, Tier } from "../ai/types";
import { upsertAi } from "../state/settings";
import { errorText, type AiStatus, type AiSystem } from "../state/useAiSystem";
import { cn } from "../utils/cn";
import { CheckCircleIcon, SpinnerIcon } from "./icons";
import { Chip, Field, PrimaryButton, Sheet, TierBadge, Toggle } from "./ui";

const ADAPTERS: AdapterId[] = ["gemini", "openai", "ollama"];
const KEY_HINT: Record<string, string> = {
  OpenRouter: "Crie em openrouter.ai/settings/keys",
  Groq: "Crie em console.groq.com/keys",
  OpenAI: "Crie em platform.openai.com/api-keys",
  Arena: "Crie em platform.arena.ai/dashboard/keys",
};
const SUGGESTIONS_MAX = 40;

export function StatusLine({ status }: { status: AiStatus | null }) {
  if (!status || status.status === "testing") return null;
  return status.status === "ok" ? (
    <p role="status" className="text-[10.5px] leading-[14px] text-[#9fdcb6]">
      OK · {status.ms} ms{status.message && ` · ${status.message}`}
    </p>
  ) : (
    <p role="alert" className="text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
      {status.message}
    </p>
  );
}

/** ID do modelo: digitação livre, com a lista do provedor como sugestão. */
function ModelField({ value, models, tier, onChange }: { value: string; models: string[] | null; tier: (model: string) => Tier; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const words = value.toLowerCase().split(/\s+/).filter(Boolean);
  // com um ID já escolhido, a lista volta inteira
  const found = (models ?? []).filter((m) => models!.includes(value) || words.every((w) => m.toLowerCase().includes(w)));
  return (
    <div onFocus={() => setOpen(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <Field label="Modelo (ID)" value={value} placeholder="Digite o ID ou busque a lista" onChange={(e) => onChange(e.target.value)} />
      {open && found.length > 0 && (
        <ul aria-label="Modelos disponíveis" className="no-scrollbar mt-1 max-h-[144px] overflow-y-auto rounded-[8px] border border-white/[0.1] bg-[#232325]">
          {found.slice(0, SUGGESTIONS_MAX).map((m) => (
            <li key={m} className="border-b border-white/[0.06] last:border-0">
              <button
                type="button"
                onClick={() => {
                  onChange(m);
                  setOpen(false);
                }}
                className={cn("flex w-full items-center gap-2 px-[10px] py-[8px] text-left text-[12px] leading-[15px]", m === value ? "text-white" : "text-[#bcbcc1]")}
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m}</span>
                <TierBadge tier={tier(m)} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Edita uma IA da fila, ou cria uma nova quando `ai` não existe. */
export function AiSheet({ ai, activate, system, onClose }: { ai?: AiConfig; /** Já abre ligada (primeiro uso). */ activate?: boolean; system: AiSystem; onClose: () => void }) {
  const [draft, setDraft] = useState<AiConfig>(() => (ai ? { ...ai, enabled: activate || ai.enabled } : createAi("openai")));
  // texto livre enquanto digita; o limite só é aplicado ao sair do campo
  const [numbers, setNumbers] = useState({ maxTokens: String(draft.maxTokens), timeoutS: String(draft.timeoutS) });
  const [showKey, setShowKey] = useState(false);
  const [list, setList] = useState<{ models: string[] | null; imageModels?: string[]; loading: boolean; error: string }>({ models: null, loading: false, error: "" });
  const [freeList, setFreeList] = useState(system.settings.freeOnly);
  const [test, setTest] = useState<AiStatus | null>(null);

  const patch = (change: Partial<AiConfig>) => {
    setTest(null);
    const p = { ...change };
    // a permissão vale para o modelo em que foi dada, e o perfil para a conta da chave
    if ("model" in p || "baseUrl" in p || "adapter" in p) p.allowPaid = false;
    if ("baseUrl" in p || "adapter" in p) p.billing = undefined;
    if (p.model !== undefined) p.image = draft.adapter !== "ollama" && (list.imageModels?.includes(p.model) || looksLikeImageModel(p.model));
    if ("baseUrl" in p || "apiKey" in p) setList({ models: null, loading: false, error: "" });
    setDraft((d) => {
      const next = { ...d, ...p };
      // acompanha o tipo e o modelo até o usuário escrever um nome
      return !("name" in p) && (!d.name || d.name === autoName(d)) ? { ...next, name: autoName(next) } : next;
    });
  };
  const current = () => normalizeAi({ ...draft, maxTokens: Number(numbers.maxTokens), timeoutS: Number(numbers.timeoutS) });
  const commitNumbers = () => {
    const { maxTokens, timeoutS } = current();
    setNumbers({ maxTokens: String(maxTokens), timeoutS: String(timeoutS) });
  };

  const setAdapter = (adapter: AdapterId) => {
    const { baseUrl, model } = createAi(adapter);
    patch({ adapter, baseUrl, model, apiKey: "" });
  };

  const fetchModels = async () => {
    const n = current();
    setList({ models: null, loading: true, error: "" });
    try {
      const { models, imageModels } = await listModels(n);
      setList({ models, imageModels, loading: false, error: models.length ? "" : "O provedor não listou modelos. Digite o ID." });
      if (!n.model && models.length && n.adapter !== "openai") patch({ model: n.adapter === "gemini" ? suggestGeminiModel(models) : models[0] });
    } catch (e) {
      setList({ models: null, loading: false, error: errorText(e) });
    }
  };

  const runTest = async () => {
    commitNumbers();
    const n = current();
    setTest({ status: "testing", ms: 0, message: "" });
    setTest(await system.test(n));
  };

  const save = () => {
    system.update((s) => ({ ais: upsertAi(s.ais, current()) }));
    onClose();
  };

  const missing = missingField(draft);
  const canList = !!draft.baseUrl.trim() && missing !== "Falta a API key";
  const preset = OPENAI_PRESETS.find((p) => p.baseUrl === draft.baseUrl);
  const { tier, fixed, reason } = tierInfo(draft);
  const blocked = tierBlock(draft, system.settings.freeOnly);
  const listed = list.models && freeList ? list.models.filter((model) => tierOf({ ...draft, model }) === "free") : list.models;
  const testing = test?.status === "testing";

  return (
    <Sheet title={ai ? "Editar IA" : "Adicionar IA"} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <span className="text-[11px] text-[#8d8d92]">Tipo</span>
          <div className="mt-[5px] flex flex-wrap gap-[6px]">
            {ADAPTERS.map((a) => (
              <Chip key={a} active={draft.adapter === a} onClick={() => draft.adapter !== a && setAdapter(a)}>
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
                <Chip key={p.label} active={p === preset} onClick={() => p !== preset && patch({ baseUrl: p.baseUrl, model: p.model, apiKey: "" })}>
                  {p.label}
                </Chip>
              ))}
              <Chip active={!preset} onClick={() => preset && patch({ baseUrl: "", model: "", apiKey: "" })}>
                Outro
              </Chip>
            </div>
          </div>
        )}

        <Field label="Nome de exibição" value={draft.name} placeholder={autoName(draft)} onChange={(e) => patch({ name: e.target.value })} />
        <Field
          label="Base URL"
          inputMode="url"
          value={draft.baseUrl}
          placeholder={draft.adapter === "ollama" ? "http://192.168.0.10:11434" : "https://…/v1"}
          onChange={(e) => patch({ baseUrl: e.target.value })}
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

        <div>
          <ModelField value={draft.model} models={listed} tier={(model) => tierOf({ ...draft, model })} onChange={(model) => patch({ model })} />
          <button type="button" onClick={() => void fetchModels()} disabled={!canList || list.loading} className="mt-1 text-[11px] text-[#bcbcc1] underline underline-offset-2 disabled:opacity-50">
            {list.loading ? "Buscando…" : listed && list.models?.length ? `${listed.length} ${listed.length === 1 ? "modelo encontrado" : "modelos encontrados"} · atualizar` : "Buscar modelos disponíveis"}
          </button>
          {!!list.models?.length && (
            <button type="button" onClick={() => setFreeList((v) => !v)} className="ml-3 mt-1 text-[11px] text-[#bcbcc1] underline underline-offset-2">
              {freeList ? "Mostrar todos" : "Mostrar só Free"}
            </button>
          )}
          {list.error && (
            <p role="alert" className="mt-1 text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
              {list.error}
            </p>
          )}
          {preset?.label === "OpenRouter" && <p className="mt-1 text-[10.5px] leading-[14px] text-[#7e7e83]">openrouter/free escolhe um modelo gratuito disponível. Para fixar um, busque a lista e use “Mostrar só Free”.</p>}
          {draft.model === "arena-auto" && <p className="mt-1 text-[10.5px] leading-[14px] text-[#7e7e83]">arena-auto é voltado a código e não informa qual modelo respondeu.</p>}
        </div>

        <div className="rounded-[8px] border border-white/[0.1] px-[10px] py-[9px]">
          <div className="flex items-center gap-[8px]">
            <span className="flex-1 text-[13px] text-[#f1f1f3]">Cobrança</span>
            {fixed ? (
              <TierBadge tier={tier} />
            ) : (
              (["free", "paid"] as const).map((t) => (
                <Chip key={t} active={tier === t} label={`Chave ${t === "free" ? "Free" : "Paga"}`} onClick={() => patch({ billing: t, allowPaid: false })}>
                  {t === "free" ? "Free" : "Pago"}
                </Chip>
              ))
            )}
          </div>
          <p className="mt-[4px] text-[10.5px] leading-[14px] text-[#7e7e83]">{reason}</p>
          {tier === "paid" && (
            <div className="mt-[8px] flex items-center justify-between gap-3 border-t border-white/[0.08] pt-[8px]">
              <div>
                <span className="text-[13px] text-[#f1f1f3]">Permitir Pagos</span>
                <p className="mt-[1px] text-[10.5px] leading-[14px] text-[#7e7e83]">{system.settings.freeOnly ? "Bloqueado enquanto “Apenas modelos Free” estiver ligado" : "Sem isto, a IA nunca é chamada"}</p>
              </div>
              <Toggle checked={draft.allowPaid} onChange={(allowPaid) => patch({ allowPaid })} label="Permitir Pagos" />
            </div>
          )}
        </div>
        {draft.adapter !== "ollama" && (
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-[13px] text-[#f1f1f3]">Gera imagens</span>
              <p className="mt-[1px] text-[10.5px] leading-[14px] text-[#7e7e83]">{draft.image ? "Só recebe pedidos de imagem. Se demorar, aumente o timeout para 120." : "Ligue se o modelo devolve imagens"}</p>
            </div>
            <Toggle checked={draft.image} onChange={(image) => patch({ image })} label="Gera imagens" />
          </div>
        )}

        <div className="grid grid-cols-2 gap-[10px]">
          <Field label="max_tokens" inputMode="numeric" value={numbers.maxTokens} onBlur={commitNumbers} onChange={(e) => setNumbers({ ...numbers, maxTokens: e.target.value.replace(/\D/g, "") })} hint="Até 8192" />
          <Field label="Timeout (segundos)" inputMode="numeric" value={numbers.timeoutS} onBlur={commitNumbers} onChange={(e) => setNumbers({ ...numbers, timeoutS: e.target.value.replace(/\D/g, "") })} hint="Sem receber dados" />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[13px] text-[#f1f1f3]">Ativa na fila</span>
          <Toggle checked={draft.enabled} onChange={(enabled) => setDraft((d) => ({ ...d, enabled }))} label="Ativa na fila" />
        </div>

        <button
          type="button"
          onClick={() => void runTest()}
          disabled={!!missing || !!blocked || testing}
          className="flex h-[34px] w-full items-center justify-center gap-[6px] rounded-[8px] border border-white/[0.1] bg-[#232325] text-[12px] text-[#d6d6d9] transition active:scale-[.98] disabled:opacity-60"
        >
          {testing ? <SpinnerIcon size={13} /> : <CheckCircleIcon size={13} />}
          {testing ? "Testando…" : "Testar conexão"}
        </button>
        <StatusLine status={test} />

        <PrimaryButton onClick={save}>Salvar</PrimaryButton>
        {missing && <p className="text-center text-[10.5px] leading-[14px] text-[#e8c786]">{missing}: a IA fica fora da fila até completar.</p>}
        {!missing && blocked && <p className="text-center text-[10.5px] leading-[14px] text-[#e8c786]">{blocked}: a IA fica fora da fila.</p>}
      </div>
    </Sheet>
  );
}
