export interface FenceInfo {
  lang: string;
  /** Texto pronto para copiar, mostrado como balão. */
  copy: boolean;
  file?: string;
  /** Pacote em que o arquivo deve ir. */
  zip?: string;
}

const KNOWN_EXT =
  /\.(html?|css|scss|m?jsx?|tsx?|json|md|txt|csv|tsv|xml|ya?ml|toml|ini|env|sql|py|java|kt|php|rb|go|rs|c|cpp|h|cs|swift|dart|sh|bat|ps1|svg|ics|vcf|srt|vtt|log|tex|pdf|docx|xlsx|png|jpe?g|webp|zip)$/i;

const attr = (info: string, names: string) => {
  const m = info.match(new RegExp(`(?:^|\\s)(?:${names})\\s*=\\s*(?:"([^"]+)"|'([^']+)'|(\\S+))`, "i"));
  return m?.[1] ?? m?.[2] ?? m?.[3];
};

/** Lê a abertura do bloco: ```copiar, ```html arquivo=index.html zip=site.zip, ```index.html ou ```html:index.html */
export function parseInfo(info: string): FenceInfo {
  const lang = info.match(/^[\w+#-]*/)![0].toLowerCase();
  const bare = info.split(/\s+/).map((w) => w.replace(/^\w+:/, "")).find((w) => !w.includes("=") && KNOWN_EXT.test(w));
  return { lang, copy: /^(copiar|copy)$/.test(lang), file: attr(info, "arquivo|file|filename") ?? [attr(info, "nome|title"), bare].find((n) => n && KNOWN_EXT.test(n)), zip: attr(info, "zip") };
}

/** Um bloco sem a cerca final foi cortado: o arquivo ainda não está completo. */
export function fenceClosed(raw: string) {
  const open = raw.match(/^[ \t]*(`{3,}|~{3,})/)?.[1];
  const last = raw.trimEnd().match(/\n[ \t>]*(`{3,}|~{3,})$/)?.[1];
  return !!open && !!last?.startsWith(open);
}

export const extension = (name: string) => name.match(/\.([^./\\]+)$/)?.[1].toLowerCase() ?? "";

/** Caminho seguro dentro de um .zip: sem subir pastas nem caracteres que o Windows recusa. */
export const safePath = (path: string) =>
  path
    .split(/[\\/]+/)
    .map((p) => p.replace(/[<>:"|?*\u0000-\u001f]/g, "_").trim())
    .filter((p) => p && !/^\.+$/.test(p))
    .join("/") || "arquivo.txt";

export const baseName = (path: string) => safePath(path).split("/").pop()!;
