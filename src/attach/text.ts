/** Texto de um arquivo, ou null se for binário. Reconhece UTF-8, UTF-16 com BOM e Windows-1252. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  let control = 0;
  for (const b of bytes.subarray(0, 65536)) {
    if (b === 0) return null;
    if (b < 9 || (b > 13 && b < 32 && b !== 27)) control++;
  }
  if (control > Math.min(bytes.length, 65536) * 0.01) return null;
  try {
    // stream: um caractere partido no fim do trecho lido não invalida o resto
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
  } catch {
    // binário compactado quase sempre tem bytes que o Windows-1252 não define
    const undefinedBytes = bytes.subarray(0, 65536).filter((b) => b === 0x81 || b === 0x8d || b === 0x8f || b === 0x90 || b === 0x9d).length;
    return undefinedBytes > Math.min(bytes.length, 65536) * 0.002 ? null : new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Trechos legíveis de um binário (.doc antigo, .xls, executável), em 8 e em 16 bits. */
export function readableStrings(bytes: Uint8Array, max: number): string {
  const found: string[] = [];
  let size = 0;
  const legible = (c: number) => c === 9 || (c >= 32 && c < 127) || (c >= 0xc0 && c <= 0xff);
  const scan = (step: 1 | 2) => {
    let run = "";
    for (let i = 0; i + step <= bytes.length && size < max; i += step) {
      const ok = legible(bytes[i]) && (step === 1 || bytes[i + 1] === 0);
      if (ok) run += String.fromCharCode(bytes[i]);
      if (!ok || i + step * 2 > bytes.length) {
        // ao menos 6 caracteres e maioria de letras: menos que isso costuma ser acaso
        if (run.length >= 6 && (run.match(/[\p{L}\d ]/gu)?.length ?? 0) > run.length * 0.7) {
          found.push(run);
          size += run.length + 1;
        }
        run = "";
      }
    }
  };
  scan(2);
  scan(1);
  return found.join("\n").slice(0, max);
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const unescapeXml = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITY[e] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

export const tidy = (s: string) =>
  s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function rtfText(rtf: string) {
  return tidy(
    rtf
      .replace(/\{\\\*?\\?(fonttbl|colortbl|stylesheet|info|pict|themedata|generator|listtable|listoverridetable)(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, "")
      .replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, "")
      .replace(/\r?\n/g, "")
      .replace(/\\'([\da-f]{2})/gi, (_, h: string) => new TextDecoder("windows-1252").decode(new Uint8Array([parseInt(h, 16)])))
      .replace(/\\u(-?\d+) ?\??/g, (_, n: string) => String.fromCharCode((Number(n) + 65536) % 65536))
      .replace(/\\(par|line|row)\b ?/g, "\n")
      .replace(/\\(tab|cell)\b ?/g, "\t")
      .replace(/\\([{}\\])/g, "$1")
      .replace(/\\[a-z]+-?\d* ?/gi, "")
      .replace(/[{}]/g, "")
  );
}
