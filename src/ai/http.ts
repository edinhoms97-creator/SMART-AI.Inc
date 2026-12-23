import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { ProviderError } from "./types";

/** Limite para consultas rápidas (lista de modelos, validação de chave). */
export const LIST_TIMEOUT_MS = 15_000;

interface Req {
  url: string;
  headers?: Record<string, string>;
  /** Com corpo = POST em JSON; sem corpo = GET. */
  body?: unknown;
  /** Envio de arquivo, no lugar do corpo JSON. */
  form?: FormData;
  signal?: AbortSignal;
  timeoutMs: number;
}

const isPrivateHost = (host: string) =>
  host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith(".local") || host === "[::1]";

/** Endereço do próprio aparelho ou da rede local. */
export function isPrivateUrl(url: string) {
  try {
    return isPrivateHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function isInsecureRemote(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

function networkError(url: string) {
  const host = new URL(url).host;
  const mixed =
    typeof location !== "undefined" &&
    location.protocol === "https:" &&
    url.startsWith("http:") &&
    !/^http:\/\/(localhost|127\.)/.test(url) &&
    !Capacitor.isNativePlatform();
  return new ProviderError(
    "rede",
    mixed
      ? `O navegador bloqueia HTTP (${host}) a partir de uma página HTTPS. Use o app Android ou um endereço HTTPS.`
      : `Sem conexão com ${host}. Verifique o endereço, a rede e se o servidor aceita esta origem (CORS).`
  );
}

interface ErrorBody {
  message?: string;
  details?: { retryDelay?: string }[];
  metadata?: { raw?: string; limit_source?: string };
}

/** Extrai a mensagem dos formatos de erro do Gemini, das APIs compatíveis com OpenAI e do Ollama. */
export function toHttpError(status: number, raw: string, retryAfter?: string | null): ProviderError {
  let detail = raw.trim().slice(0, 300);
  let retryAfterMs = retryAfter && Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : undefined;
  // cota diária do OpenRouter: é uma só para todos os modelos gratuitos da conta
  const daily = status === 429 && /free-models-per-day|openrouter_free_tier_daily/.test(raw);
  try {
    const json = JSON.parse(raw);
    const err: ErrorBody | string = (Array.isArray(json) ? json[0] : json)?.error ?? json;
    if (typeof err === "string") detail = err;
    else {
      detail = err.message ?? detail;
      // o OpenRouter esconde a causa em metadata.raw e só diz "Provider returned error"
      if (/^provider returned error$/i.test(detail) && typeof err.metadata?.raw === "string") detail = err.metadata.raw.slice(0, 300);
      const delay = err.details?.find?.((d) => d.retryDelay)?.retryDelay;
      if (delay) retryAfterMs = parseFloat(delay) * 1000;
    }
  } catch {
    // corpo não é JSON: usa o texto puro
  }
  const kind = status === 402 ? "402" : status === 429 ? "429" : status === 408 ? "timeout" : status >= 500 ? "5xx" : "config";
  return new ProviderError(kind, `HTTP ${status}${detail ? `: ${detail}` : ""}`, { status, retryAfterMs, scope: daily ? "free" : status === 401 ? "key" : undefined });
}

/**
 * No Android, quando a WebView recusa a requisição (CORS do servidor, por exemplo),
 * refaz pela camada HTTP nativa. A resposta chega inteira, sem streaming.
 */
async function nativeFetch({ url, headers, body, timeoutMs }: Req): Promise<Response> {
  try {
    const res = await CapacitorHttp.request({
      url,
      method: body === undefined ? "GET" : "POST",
      headers,
      data: body,
      responseType: "text",
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    return new Response(typeof res.data === "string" ? res.data : JSON.stringify(res.data), { status: res.status, headers: res.headers });
  } catch (e) {
    if (/time.?out/i.test(String(e))) throw new ProviderError("timeout", `Timeout: sem resposta em ${timeoutMs / 1000}s`);
    throw networkError(url);
  }
}

/** Tempo total da resposta nativa, em múltiplos do tempo limite por inatividade. */
const NATIVE_TOTAL_FACTOR = 4;

const jsonHeaders = (req: Req): Record<string, string> => ({ ...(req.body === undefined ? {} : { "Content-Type": "application/json" }), ...req.headers });
const payload = (req: Req) => ({ method: req.body === undefined && !req.form ? "GET" : "POST", body: req.form ?? (req.body === undefined ? undefined : JSON.stringify(req.body)) });

/** Baixa um arquivo (áudio, vídeo). O limite de tempo vale para o total. */
export async function requestBlob(req: Req): Promise<Blob> {
  const ctl = new AbortController();
  const cancel = () => ctl.abort();
  if (req.signal?.aborted) cancel();
  req.signal?.addEventListener("abort", cancel);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, req.timeoutMs);
  try {
    const res = await fetch(req.url, { ...payload(req), headers: jsonHeaders(req), signal: ctl.signal });
    if (!res.ok) throw toHttpError(res.status, await res.text(), res.headers.get("retry-after"));
    return await res.blob();
  } catch (e) {
    if (req.signal?.aborted || e instanceof ProviderError) throw e;
    if (timedOut) throw new ProviderError("timeout", `Timeout: sem resposta em ${req.timeoutMs / 1000}s`);
    if (!Capacitor.isNativePlatform()) throw networkError(req.url);
    // sem CORS no servidor: a camada nativa baixa e devolve base64
    // ela não aceita cancelamento: parar ou estourar o tempo só deixa de esperar por ela
    const stopped = new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(ctl.signal.reason), { once: true }));
    const native = CapacitorHttp.request({ url: req.url, method: payload(req).method, headers: jsonHeaders(req), data: req.body, responseType: "blob", connectTimeout: req.timeoutMs, readTimeout: req.timeoutMs });
    const res = await Promise.race([native, stopped]).catch((err) => {
      if (req.signal?.aborted) throw err;
      throw timedOut ? new ProviderError("timeout", `Timeout: sem resposta em ${req.timeoutMs / 1000}s`) : networkError(req.url);
    });
    if (res.status >= 400) throw toHttpError(res.status, typeof res.data === "string" ? res.data : JSON.stringify(res.data));
    const type = Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    return new Blob([Uint8Array.from(atob(String(res.data).replace(/\s/g, "")), (c) => c.charCodeAt(0))], { type });
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener("abort", cancel);
  }
}

/** Envia a requisição e entrega a resposta linha a linha (SSE e NDJSON). */
export async function* streamLines(req: Req): AsyncGenerator<string> {
  const headers = jsonHeaders(req);
  const ctl = new AbortController();
  const cancel = () => ctl.abort();
  if (req.signal?.aborted) cancel();
  req.signal?.addEventListener("abort", cancel);

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (ms = req.timeoutMs) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, ms);
  };
  const aborted = new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(ctl.signal.reason), { once: true }));
  aborted.catch(() => undefined);

  try {
    arm();
    let res: Response;
    try {
      res = await fetch(req.url, {
        ...payload(req),
        headers,
        signal: ctl.signal,
      });
    } catch (e) {
      if (ctl.signal.aborted || req.form || !Capacitor.isNativePlatform()) throw e;
      // sem streaming nada chega até o fim: o limite por inatividade fica com a camada nativa
      arm(req.timeoutMs * NATIVE_TOTAL_FACTOR);
      res = await Promise.race([nativeFetch({ ...req, headers }), aborted]);
    }
    if (!res.ok) throw toHttpError(res.status, await res.text(), res.headers.get("retry-after"));

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      // comentário SSE (": OPENROUTER PROCESSING") mantém a conexão aberta, mas não é progresso
      if ([...lines, buffer].some((l) => l.trim() && !l.startsWith(":"))) arm();
      for (const line of lines) if (line.trim()) yield line.trim();
      if (done) return;
    }
  } catch (e) {
    if (req.signal?.aborted) throw e;
    if (timedOut) throw new ProviderError("timeout", `Timeout: sem resposta em ${req.timeoutMs / 1000}s`);
    if (e instanceof ProviderError) throw e;
    throw networkError(req.url);
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener("abort", cancel);
    ctl.abort();
  }
}

export async function requestJson<T>(req: Req): Promise<T> {
  let raw = "";
  for await (const line of streamLines(req)) raw += line;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ProviderError("config", `Resposta inesperada de ${new URL(req.url).host}: o endereço é mesmo o da API?`);
  }
}

export const getJson = <T>(req: Omit<Req, "body">) => requestJson<T>(req);

/** Itera os eventos `data:` de uma resposta SSE. */
export async function* streamSse<T>(req: Req): AsyncGenerator<T> {
  for await (const line of streamLines(req)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return;
    let event: T;
    try {
      event = JSON.parse(data) as T;
    } catch {
      throw new ProviderError("5xx", "O provedor enviou uma resposta corrompida");
    }
    yield event;
  }
}

/** Acumula o texto do stream e mede tempos reais. */
export function createCollector(onText: (t: string) => void) {
  const start = performance.now();
  let text = "";
  let firstTokenMs: number | undefined;
  return {
    push(chunk: string | undefined) {
      if (!chunk) return;
      firstTokenMs ??= performance.now() - start;
      text += chunk;
      onText(text);
    },
    finish({ tokens, seconds, truncated = false, emptyReason }: { tokens?: number; seconds?: number; truncated?: boolean; emptyReason?: string } = {}) {
      const totalMs = performance.now() - start;
      if (!text.trim()) {
        if (truncated) throw new ProviderError("limite", "O modelo usou todo o max_tokens antes de escrever a resposta. Aumente o max_tokens desta IA ou use outro modelo.");
        throw new ProviderError("config", emptyReason ?? "O modelo terminou sem gerar texto");
      }
      return {
        // cortada no limite: o fim fica intacto para a continuação se encaixar
        text: truncated ? text.trimStart() : text.trim(),
        firstTokenMs: firstTokenMs ?? totalMs,
        totalMs,
        tokensPerSecond: tokens ? tokens / (seconds || totalMs / 1000) : undefined,
        truncated,
      };
    },
  };
}
