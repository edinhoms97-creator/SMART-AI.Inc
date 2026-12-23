import { useCallback, useEffect, useRef, useState } from "react";
import { suggestGeminiModel } from "../ai/gemini";
import { isInsecureRemote } from "../ai/http";
import { normalizeOllamaUrl, OLLAMA_DEFAULT_URL } from "../ai/ollama";
import { needsKey, normalizeOpenAiUrl, OPENAI_PRESETS } from "../ai/openai";
import type { ProviderId } from "../ai/types";
import type { Settings } from "../state/settings";
import { errorText, probe, type AiSystem } from "../state/useAiSystem";
import { cn } from "../utils/cn";
import { CheckCircleIcon, SpinnerIcon } from "./icons";
import { Chip, Field, FIELD, PrimaryButton, Sheet, Toggle } from "./ui";

export const PROVIDER_NAME: Record<ProviderId, string> = { ollama: "Ollama local", gemini: "Google Gemini", openai: "OpenAI / OpenRouter" };

type Draft = Pick<Settings, ProviderId>;
type Test = { status: "idle" | "testing" } | { status: "ok"; count: number; ms: number } | { status: "error"; message: string };

const EMPTY: Draft = { ollama: { baseUrl: "", nodes: [] }, gemini: { apiKey: "", models: [] }, openai: { baseUrl: "", apiKey: "", models: [] } };

function ModelSelect({ label, value, models, optional, onChange }: { label: string; value: string; models: string[]; optional?: boolean; onChange: (v: string) => void }) {
  if (!models.length) return <Field label={label} value={value} placeholder={optional ? "Opcional" : "ID do modelo"} onChange={(e) => onChange(e.target.value.trim())} />;
  const options = value && !models.includes(value) ? [value, ...models] : models;
  return (
    <label className="block">
      <span className="text-[11px] text-[#8d8d92]">{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(FIELD, "mt-[5px]")}>
        {(optional || !value) && <option value="">{optional ? "Nenhum" : "Escolha um modelo"}</option>}
        {options.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Configuração de um provedor: usada no primeiro acesso e no Painel de Controle. */
export function ProviderSheet({ provider, system, onClose }: { provider: ProviderId; system: AiSystem; onClose: () => void }) {
  const { settings, update } = system;
  const [draft, setDraft] = useState<Draft>(() => ({
    ollama: settings.ollama.baseUrl ? settings.ollama : { baseUrl: OLLAMA_DEFAULT_URL, nodes: [] },
    gemini: settings.gemini,
    openai: settings.openai.baseUrl ? settings.openai : { ...settings.openai, baseUrl: OPENAI_PRESETS[0].baseUrl },
  }));
  const [test, setTest] = useState<Test>({ status: "idle" });
  const [models, setModels] = useState<string[]>([]);
  const [showKey, setShowKey] = useState(false);

  const configured = provider === "ollama" ? !!settings.ollama.baseUrl : provider === "gemini" ? !!settings.gemini.apiKey : !!settings.openai.models.length;

  const normalized = useCallback(
    (d: Draft): Draft => ({
      ollama: { ...d.ollama, baseUrl: normalizeOllamaUrl(d.ollama.baseUrl) },
      gemini: { ...d.gemini, apiKey: d.gemini.apiKey.trim() },
      openai: { ...d.openai, baseUrl: normalizeOpenAiUrl(d.openai.baseUrl), apiKey: d.openai.apiKey.trim() },
    }),
    []
  );

  const runTest = useCallback(
    async (d: Draft) => {
      const n = normalized(d);
      setDraft(n);
      setTest({ status: "testing" });
      try {
        const { models: found, ms } = await probe(provider, n);
        setModels(found);
        setTest({ status: "ok", count: found.length, ms });
        setDraft((cur) => {
          if (provider === "ollama") {
            const known = new Map(cur.ollama.nodes.map((x) => [x.tag, x.enabled]));
            const nodes = found.map((tag) => ({ tag, enabled: known.get(tag) ?? false }));
            // primeira configuração: já deixa um modelo pronto para uso
            if (nodes.length && !nodes.some((x) => x.enabled)) nodes[0].enabled = true;
            return { ...cur, ollama: { ...cur.ollama, nodes } };
          }
          if (provider === "gemini" && !cur.gemini.models[0]) return { ...cur, gemini: { ...cur.gemini, models: [suggestGeminiModel(found)] } };
          return cur;
        });
      } catch (e) {
        setModels([]);
        setTest({ status: "error", message: errorText(e) });
      }
    },
    [normalized, provider]
  );

  // ao editar um provedor já configurado, traz a lista atual de modelos
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (configured) void runTest(draft);
  }, [configured, draft, runTest]);

  const setModel = (p: "gemini" | "openai", i: 0 | 1, v: string) =>
    setDraft((d) => {
      const next = [d[p].models[0] ?? "", d[p].models[1] ?? ""];
      next[i] = v;
      return { ...d, [p]: { ...d[p], models: next } };
    });

  const ready =
    provider === "ollama"
      ? !!draft.ollama.baseUrl.trim() && draft.ollama.nodes.length > 0
      : provider === "gemini"
        ? !!draft.gemini.apiKey.trim() && !!draft.gemini.models[0]
        : !!draft.openai.baseUrl.trim() && !!draft.openai.models[0] && (!!draft.openai.apiKey.trim() || !needsKey(draft.openai.baseUrl));

  const save = () => {
    const n = normalized(draft);
    const clean = (list: string[]) => [...new Set(list.filter(Boolean))];
    n.gemini = { ...n.gemini, models: clean(n.gemini.models) };
    n.openai = { ...n.openai, models: clean(n.openai.models) };
    update({ [provider]: n[provider] } as Partial<Settings>);
    onClose();
  };
  const remove = () => {
    update({ [provider]: EMPTY[provider] } as Partial<Settings>);
    onClose();
  };

  const canTest = provider === "gemini" ? !!draft.gemini.apiKey.trim() : provider === "ollama" ? !!draft.ollama.baseUrl.trim() : !!draft.openai.baseUrl.trim();

  return (
    <Sheet title={PROVIDER_NAME[provider]} onClose={onClose}>
      <div className="space-y-3">
        {provider === "ollama" && (
          <Field
            label="Base URL"
            inputMode="url"
            value={draft.ollama.baseUrl}
            placeholder="http://192.168.0.10:11434"
            onChange={(e) => setDraft({ ...draft, ollama: { ...draft.ollama, baseUrl: e.target.value } })}
            hint="No celular, 127.0.0.1 é o próprio aparelho. Para usar o PC, informe o IP dele na rede e inicie o Ollama com OLLAMA_HOST=0.0.0.0."
          />
        )}
        {provider === "openai" && (
          <>
            <div className="flex gap-[6px]">
              {OPENAI_PRESETS.map((p) => (
                <Chip key={p.label} active={draft.openai.baseUrl === p.baseUrl} onClick={() => setDraft({ ...draft, openai: { ...draft.openai, baseUrl: p.baseUrl, models: [] } })}>
                  {p.label}
                </Chip>
              ))}
            </div>
            <Field
              label="Base URL"
              inputMode="url"
              value={draft.openai.baseUrl}
              placeholder="https://…/v1"
              onChange={(e) => setDraft({ ...draft, openai: { ...draft.openai, baseUrl: e.target.value } })}
              hint={isInsecureRemote(draft.openai.baseUrl) ? "Atenção: HTTP sem criptografia. A chave e as mensagens podem ser lidas no caminho." : undefined}
            />
          </>
        )}
        {provider !== "ollama" && (
          <div>
            <Field
              label="API key"
              type={showKey ? "text" : "password"}
              value={draft[provider].apiKey}
              placeholder={provider === "gemini" ? "Crie em aistudio.google.com/apikey" : needsKey(draft.openai.baseUrl) ? "sk-…" : "Opcional em servidores locais"}
              onChange={(e) => setDraft({ ...draft, [provider]: { ...draft[provider], apiKey: e.target.value } })}
              hint="Fica salva somente neste aparelho, sem criptografia, e é enviada apenas ao provedor."
            />
            <button type="button" onClick={() => setShowKey((v) => !v)} className="mt-1 text-[11px] text-[#bcbcc1] underline underline-offset-2">
              {showKey ? "Ocultar chave" : "Mostrar chave"}
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => void runTest(draft)}
          disabled={!canTest || test.status === "testing"}
          className={cn(
            "flex h-[34px] w-full items-center justify-center gap-[6px] rounded-[8px] border bg-[#232325] text-[12px] transition active:scale-[.98] disabled:opacity-60",
            test.status === "ok" ? "border-[#3dbf6b]/40 text-[#9fdcb6]" : "border-white/[0.1] text-[#d6d6d9]"
          )}
        >
          {test.status === "testing" ? <SpinnerIcon size={13} /> : <CheckCircleIcon size={13} />}
          {test.status === "testing" ? "Conectando…" : test.status === "ok" ? `Conexão OK · ${test.count} ${test.count === 1 ? "modelo" : "modelos"} · ${test.ms}ms` : "Testar e buscar modelos"}
        </button>
        {test.status === "error" && (
          <p role="alert" className="text-[11px] leading-[15px] text-[#d99a86] [overflow-wrap:anywhere]">
            {test.message}
          </p>
        )}
        {test.status === "ok" && !test.count && (
          <p className="text-[11px] leading-[15px] text-[#e8c786]">
            {provider === "ollama" ? "Nenhum modelo instalado. No servidor, rode por exemplo: ollama pull llama3.1:8b" : "O provedor não listou modelos. Informe o ID manualmente."}
          </p>
        )}

        {provider === "ollama" && draft.ollama.nodes.length > 0 && (
          <div>
            <span className="text-[11px] text-[#8d8d92]">Modelos na fila</span>
            <ul className="mt-1 divide-y divide-white/[0.08]">
              {draft.ollama.nodes.map((n) => (
                <li key={n.tag} className="flex items-center justify-between gap-3 py-[8px]">
                  <span className="min-w-0 truncate text-[13px] text-[#f1f1f3]">{n.tag}</span>
                  <Toggle
                    checked={n.enabled}
                    label={`Usar ${n.tag}`}
                    onChange={(enabled) =>
                      setDraft({ ...draft, ollama: { ...draft.ollama, nodes: draft.ollama.nodes.map((x) => (x.tag === n.tag ? { ...x, enabled } : x)) } })
                    }
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
        {provider !== "ollama" && (test.status !== "idle" || configured) && (
          <>
            <ModelSelect label="Modelo" value={draft[provider].models[0] ?? ""} models={models} onChange={(v) => setModel(provider, 0, v)} />
            <ModelSelect label="Modelo reserva (assume em 429, 5xx ou timeout)" optional value={draft[provider].models[1] ?? ""} models={models} onChange={(v) => setModel(provider, 1, v)} />
          </>
        )}

        <PrimaryButton onClick={save} disabled={!ready}>
          Salvar
        </PrimaryButton>
        {configured && (
          <button type="button" onClick={remove} className="w-full py-1 text-[12px] text-[#d99a86]">
            Remover provedor
          </button>
        )}
      </div>
    </Sheet>
  );
}
