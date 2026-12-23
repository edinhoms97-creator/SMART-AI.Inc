import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { parseDocument, type Run } from "./document";

const PAGE = { w: 595.28, h: 841.89, margin: 56 }; // A4
const WIDTH = PAGE.w - PAGE.margin * 2;
const HEADING = [20, 16, 14, 12.5, 11.5, 11];
const BODY = 11;
const INK = rgb(0.1, 0.1, 0.11);
const GREY = rgb(0.72, 0.72, 0.74);
const LINK = rgb(0.02, 0.35, 0.7);

const SWAP: Record<string, string> = { "→": "->", "←": "<-", "⇒": "=>", "↔": "<->", "≥": ">=", "≤": "<=", "≠": "!=", "≈": "~", "−": "-", "‑": "-", "✓": "[x]", "✔": "[x]", "✅": "[x]", "☑": "[x]", "☐": "[ ]", "❌": "[ ]", "✗": "[ ]", "●": "•", "▪": "•", "◦": "•", "\t": "    " };

interface Piece {
  text: string;
  font: PDFFont;
  size: number;
  link: boolean;
  strike: boolean;
}

/** Soma letra a letra: a medida da biblioteca desconta o kerning, que o desenho não aplica. */
const widthOf = (font: PDFFont, text: string, size: number) => [...text].reduce((w, c) => w + font.widthOfTextAtSize(c, size), 0);

export async function buildPdf(markdown: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const embed = (f: StandardFonts) => pdf.embedFont(f);
  const [regular, bold, italic, boldItalic, mono] = await Promise.all([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique, StandardFonts.Courier].map(embed));
  const known = new Set(regular.getCharacterSet());

  /** As fontes padrão do PDF só têm o alfabeto latino. Emojis saem; letras de outros alfabetos não podem sumir em silêncio. */
  const latin = (text: string) =>
    [...text.normalize("NFC")]
      .map((c) => {
        if (c === "\n" || known.has(c.codePointAt(0)!)) return c;
        if (SWAP[c]) return SWAP[c];
        if (/\p{L}|\p{N}/u.test(c)) throw new Error(`O PDF só aceita o alfabeto latino, e o texto tem “${c}”. Peça em .docx`);
        if (/\p{Zs}/u.test(c)) return " ";
        return /\p{Extended_Pictographic}|\p{M}|\p{Cf}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\p{Cc}/u.test(c) ? "" : "?";
      })
      .join("");

  let page: PDFPage = pdf.addPage([PAGE.w, PAGE.h]);
  let y = PAGE.h - PAGE.margin;
  const newPage = () => {
    page = pdf.addPage([PAGE.w, PAGE.h]);
    y = PAGE.h - PAGE.margin;
  };
  const room = (height: number) => {
    if (y - height < PAGE.margin && y < PAGE.h - PAGE.margin) newPage();
  };

  const pieces = (runs: Run[], size: number, allBold = false): Piece[] =>
    runs.flatMap((r) => {
      const strong = allBold || r.bold;
      const font = r.code ? mono : strong && r.italic ? boldItalic : strong ? bold : r.italic ? italic : regular;
      const base = { font, size: r.code ? size * 0.92 : size, strike: !!r.strike };
      const url = r.link && !r.link.includes(r.text) ? [{ ...base, text: ` (${latin(r.link)})`, link: true }] : [];
      return [{ ...base, text: latin(r.text), link: !!r.link }, ...url];
    });

  /** Quebra em linhas pela largura medida na fonte; uma palavra maior que a linha é cortada. */
  const wrap = (input: Piece[], width: number): Piece[][] => {
    const lines: Piece[][] = [[]];
    let x = 0;
    const put = (p: Piece, text: string, w: number) => {
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (last && last.font === p.font && last.size === p.size && last.link === p.link && last.strike === p.strike) last.text += text;
      else line.push({ ...p, text });
      x += w;
    };
    const wrapLine = () => {
      lines.push([]);
      x = 0;
    };
    for (const p of input) {
      for (const token of p.text.match(/\n|[^\S\n]+|\S+/g) ?? []) {
        if (token === "\n") {
          wrapLine();
          continue;
        }
        const w = widthOf(p.font, token, p.size);
        if (x + w <= width) {
          put(p, token, w);
          continue;
        }
        const space = !token.trim();
        if (space && p.font !== mono) {
          wrapLine();
          continue;
        }
        if (x > 0) wrapLine();
        if (w <= width) put(p, token, w);
        else
          for (const c of token) {
            const cw = widthOf(p.font, c, p.size);
            if (x + cw > width) wrapLine();
            put(p, c, cw);
          }
      }
    }
    return lines;
  };

  const drawLine = (line: Piece[], x: number, top: number, size: number) => {
    const base = top - size;
    for (const p of line) {
      const w = widthOf(p.font, p.text, p.size);
      page.drawText(p.text, { x, y: base, size: p.size, font: p.font, color: p.link ? LINK : INK });
      if (p.strike) page.drawLine({ start: { x, y: base + size * 0.3 }, end: { x: x + w, y: base + size * 0.3 }, thickness: 0.7, color: INK });
      x += w;
    }
  };

  const text = (runs: Run[], { size = BODY, strong = false, left = 0, after = 8, marker = "", quote = false } = {}) => {
    const lh = size * 1.42;
    wrap(pieces(runs, size, strong), WIDTH - left).forEach((line, i) => {
      room(lh);
      if (marker && i === 0) page.drawText(marker, { x: PAGE.margin + left - 6 - widthOf(regular, marker, size), y: y - size, size, font: regular, color: INK });
      if (quote) page.drawLine({ start: { x: PAGE.margin + left - 9, y }, end: { x: PAGE.margin + left - 9, y: y - lh }, thickness: 1.5, color: GREY });
      drawLine(line, PAGE.margin + left, y, size);
      y -= lh;
    });
    y -= after;
  };

  const table = (rows: Run[][][]) => {
    const size = 9.5;
    const lh = size * 1.38;
    const pad = 5;
    const cols = Math.max(...rows.map((r) => r.length));
    const weight = Array.from({ length: cols }, (_, c) => Math.min(40, Math.max(6, ...rows.map((r) => (r[c] ?? []).reduce((n, x) => n + x.text.length, 0)))));
    const total = weight.reduce((a, b) => a + b, 0);
    const widths = weight.map((w) => (WIDTH * w) / total);
    const pageLines = Math.floor((PAGE.h - PAGE.margin * 2 - pad * 2) / lh);
    rows.forEach((row, i) => {
      const cells = widths.map((w, c) => wrap(pieces(row[c] ?? [], size, i === 0), w - pad * 2));
      const count = Math.max(1, ...cells.map((c) => c.length));
      for (let from = 0; from < count; ) {
        const left = count - from;
        // uma linha só é dividida entre páginas quando não cabe inteira em nenhuma
        room((left <= pageLines ? left : 1) * lh + pad * 2);
        const n = Math.min(left, Math.max(1, Math.floor((y - PAGE.margin - pad * 2) / lh)));
        const height = n * lh + pad * 2;
        let x = PAGE.margin;
        widths.forEach((w, c) => {
          page.drawRectangle({ x, y: y - height, width: w, height, borderWidth: 0.6, borderColor: GREY, ...(i === 0 ? { color: rgb(0.95, 0.95, 0.96) } : {}) });
          cells[c].slice(from, from + n).forEach((line, k) => drawLine(line, x + pad, y - pad - k * lh, size));
          x += w;
        });
        y -= height;
        from += n;
      }
    });
    y -= 10;
  };

  let inList = false;
  for (const b of parseDocument(markdown)) {
    if (inList && b.type !== "item") y -= 5;
    inList = b.type === "item";
    if (b.type === "heading") {
      const size = HEADING[b.level - 1];
      if (y < PAGE.h - PAGE.margin) y -= 6;
      room(size * 1.42 + BODY * 3); // um título não fica sozinho no fim da página
      text(b.runs, { size, strong: true, after: 6 });
    } else if (b.type === "paragraph") text(b.runs, { left: b.indent * 20 + (b.quote ? 14 : 0), quote: b.quote });
    else if (b.type === "item") text(b.runs, { left: (b.level + 1) * 20, after: 3, marker: b.ordered ? `${b.number}.` : "•" });
    else if (b.type === "table") table(b.rows);
    else if (b.type === "rule") {
      room(16);
      page.drawLine({ start: { x: PAGE.margin, y: y - 4 }, end: { x: PAGE.w - PAGE.margin, y: y - 4 }, thickness: 0.7, color: GREY });
      y -= 16;
    } else text([{ text: b.text, code: true }], { size: 9.5, left: 10, after: 10, quote: true });
  }
  return pdf.save();
}
