interface Recognition {
  lang: string;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

/** Ditado pela Web Speech API. Retorna null onde ela não existe (caso da WebView do Android). */
export function startDictation({ onText, onEnd }: { onText: (t: string) => void; onEnd: (error?: string) => void }): (() => void) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec = new Ctor();
  let error: string | undefined;
  rec.lang = "pt-BR";
  rec.interimResults = true;
  rec.onresult = (e) => onText(Array.from(e.results, (r) => r[0].transcript).join(""));
  rec.onerror = (e) => (error = e.error === "not-allowed" ? "Permita o uso do microfone" : e.error === "aborted" ? undefined : "Não foi possível ouvir");
  rec.onend = () => onEnd(error);
  try {
    rec.start();
  } catch {
    return null;
  }
  return () => rec.stop();
}
