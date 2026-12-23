import type { RawMeasure, RawNode } from "../mapping";

const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "TEMPLATE", "NOSCRIPT", "BR", "HEAD"]);
const MAX_NODES = 600;
const MAX_RULES = 80;
const STYLE = [
  "display", "position", "flexDirection", "justifyContent", "alignItems", "gridTemplateColumns", "gap", "padding", "margin", "maxWidth",
  "fontFamily", "fontSize", "fontWeight", "lineHeight", "borderRadius", "boxShadow", "backgroundImage",
] as const;

const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const hexes = new Map<string, string>();

/** Qualquer cor CSS (rgb, oklch…) em hexadecimal; "" para transparente. */
function toHex(color: string): string {
  const known = hexes.get(color);
  if (known !== undefined || !ctx) return known ?? color;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  const hex = a === 0 ? "" : `#${[r, g, b, ...(a < 255 ? [a] : [])].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  hexes.set(color, hex);
  return hex;
}

/** Componente React que tem este elemento como raiz. O React é o que o próprio app embute, então o formato é conhecido. */
function componentOf(el: Element): string {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  let fiber = key ? (el as unknown as Record<string, any>)[key].return : null;
  for (; fiber && typeof fiber.type !== "string"; fiber = fiber.return) {
    const type = fiber.type?.render ?? fiber.type?.type ?? fiber.type;
    if (typeof type === "function" && (type.displayName || type.name)) return type.displayName || type.name;
  }
  return "";
}

function describe(el: Element, path: string): RawNode {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const hidden = !r.width || !r.height || cs.visibility === "hidden";
  const style: Record<string, string> = { color: toHex(cs.color), background: toHex(cs.backgroundColor) };
  if (cs.borderTopStyle !== "none" && parseFloat(cs.borderTopWidth)) style.border = `${cs.borderTopWidth} ${cs.borderTopStyle} ${toHex(cs.borderTopColor)}`;
  for (const k of STYLE) style[k] = cs[k];
  const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(" ");
  return {
    path,
    tag: el.tagName.toLowerCase(),
    id: el.id,
    classes: [...el.classList],
    label: el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.getAttribute("alt") ?? "",
    component: componentOf(el),
    text: (own.trim() || (/^(BUTTON|A|LABEL|H\d)$/.test(el.tagName) ? el.textContent ?? "" : "")).replace(/\s+/g, " ").trim().slice(0, 60),
    rect: hidden ? null : { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
    style,
  };
}

const inside = (css: string) => css.slice(css.indexOf("{") + 1, css.lastIndexOf("}")).replace(/\s+/g, " ").trim();

function readRules(rules: CSSRuleList, selector: string, out: Pick<RawMeasure, "media" | "vars">) {
  for (const r of rules) {
    if (r instanceof CSSMediaRule) {
      if (!/width|height|orientation/.test(r.conditionText)) continue;
      const texts = selector ? [`${selector} { ${inside(r.cssText)} }`] : [...r.cssRules].map((c) => c.cssText.replace(/\s+/g, " "));
      for (const rule of texts) if (out.media.length < MAX_RULES) out.media.push({ condition: r.conditionText, rule: rule.slice(0, 300) });
      continue;
    }
    if (r instanceof CSSStyleRule && /:root|^html$/.test(r.selectorText))
      for (const name of r.style) if (name.startsWith("--") && !name.startsWith("--tw-")) out.vars[name] = r.style.getPropertyValue(name).replace(/\s+/g, " ").trim();
    if ("cssRules" in r) readRules(r.cssRules as CSSRuleList, r instanceof CSSStyleRule ? r.selectorText : selector, out);
  }
}

/** Mede a página renderizada, na largura atual do iframe. */
export function collect(): RawMeasure {
  const nodes: RawNode[] = [];
  const walk = (el: Element, path: string) => {
    if (SKIP.has(el.tagName) || nodes.length >= MAX_NODES) return;
    nodes.push(describe(el, path));
    if (el.tagName.toLowerCase() === "svg") return;
    [...el.children].forEach((c, i) => walk(c, `${path}>${i}`));
  };
  walk(document.body, "0");
  const rules: Pick<RawMeasure, "media" | "vars"> = { media: [], vars: {} };
  for (const sheet of document.styleSheets) {
    try {
      readRules(sheet.cssRules, "", rules);
    } catch {
      // folha de outro domínio: o navegador não deixa ler
    }
  }
  return { title: document.title, width: innerWidth, viewportHeight: innerHeight, pageHeight: document.documentElement.scrollHeight, nodes, ...rules };
}
