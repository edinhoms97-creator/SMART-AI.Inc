import type { WebProject } from "./project";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RawNode {
  /** Posição na árvore: "0>1>0". O pai é o prefixo. */
  path: string;
  tag: string;
  id: string;
  classes: string[];
  label: string;
  component: string;
  text: string;
  /** null = não aparece nesta largura. */
  rect: Rect | null;
  /** Cores em hexadecimal, "" se transparente. */
  style: Record<string, string>;
}

/** O que o iframe mede em uma largura de tela. */
export interface RawMeasure {
  title: string;
  width: number;
  viewportHeight: number;
  pageHeight: number;
  nodes: RawNode[];
  media: { condition: string; rule: string }[];
  vars: Record<string, string>;
}

interface Box extends Rect {
  larguraPct: number;
  alturaPct: number;
}

export interface MappedComponent {
  nome: string;
  elemento: string;
  nivel: number;
  quantidade?: number;
  textos?: string[];
  mobile: Box | "oculto";
  desktop: Box | "oculto";
  estilo: Record<string, string>;
  responsivo?: string[];
}

export interface Mapping {
  titulo: string;
  tipo: "html" | "react";
  telas: Record<"mobile" | "desktop", { largura: number; altura: number; alturaDaPagina: number }>;
  componentes: MappedComponent[];
  componentesOmitidos?: number;
  tokens: {
    cores: { valor: string; uso: string[]; vezes: number }[];
    espacamentos: string[];
    raios: string[];
    fontes: string[];
    tamanhosDeFonte: string[];
    variaveis?: Record<string, string>;
  };
  responsividade: { condicao: string; regras: string[] }[];
}

const MAX_COMPONENTS = 60;
const MAX_VARS = 40;
const SEMANTIC = new Set("header nav main section article aside footer form button input textarea select table ul ol dialog figure img svg video canvas h1 h2 h3".split(" "));
/** Classe de utilidade do Tailwind: descreve estilo, não serve como nome. */
const UTILITY = /[:[\]/]|^-|^(flex|grid|block|inline|hidden|absolute|relative|fixed|sticky|container|group|peer|truncate|border|rounded|shadow|transition|uppercase|italic|underline|antialiased)$|^(p|m|w|h|gap|bg|text|font|border|rounded|shadow|flex|grid|items|justify|content|self|space|divide|min|max|top|left|right|bottom|inset|z|opacity|overflow|leading|tracking|size|ring|from|to|via|col|row|order|transition|duration|ease|animate|cursor|object|aspect|backdrop|scale|translate|rotate|select|pointer|whitespace|break|line|list|sr|not|outline)[xytrblse]?-/;

const pascal = (s: string) =>
  s
    .replace(/__|--/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");

const ownClass = (n: RawNode) => n.classes.find((c) => !UTILITY.test(c));
const hasBox = (n: RawNode) => !!(n.style.background || n.style.border || (n.style.boxShadow && n.style.boxShadow !== "none") || /gradient|url/.test(n.style.backgroundImage ?? ""));
const isComponent = (n: RawNode) => n.tag !== "body" && (!!n.component || SEMANTIC.has(n.tag) || (!!n.id && n.id !== "root") || (hasBox(n) && n.tag !== "span"));
const nameOf = (n: RawNode) => n.component || pascal(n.id ? n.id : (ownClass(n) ?? n.tag)) || n.tag;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf(">")));
const elementOf = (n: RawNode) => `${n.tag}${n.id ? `#${n.id}` : ""}${ownClass(n) ? `.${ownClass(n)}` : ""}`;
const pct = (part: number, whole: number) => Math.round((part / whole) * 1000) / 10;
const box = (n: RawNode | undefined, m: RawMeasure): Box | "oculto" => (n?.rect ? { ...n.rect, larguraPct: pct(n.rect.w, m.width), alturaPct: pct(n.rect.h, m.viewportHeight) } : "oculto");
const isNoise = (v: string | undefined) => !v || /^(none|normal|auto|0px|0px 0px|normal normal|static|0)$/.test(v);
const columns = (v: string) => (isNoise(v) ? 0 : v.split(" ").length);

function styleOf({ tag, style: s }: RawNode): Record<string, string> {
  const flex = s.display?.includes("flex");
  const grid = s.display?.includes("grid");
  const all: Record<string, string | undefined | false> = {
    fundo: s.background || (!isNoise(s.backgroundImage) && s.backgroundImage),
    cor: s.color,
    fonte: tag !== "img" && tag !== "svg" && `${s.fontWeight} ${s.fontSize}/${s.lineHeight}`,
    padding: s.padding,
    margin: s.margin,
    gap: (flex || grid) && s.gap,
    layout: flex ? ["flex " + s.flexDirection, !isNoise(s.justifyContent) && `justify ${s.justifyContent}`, !isNoise(s.alignItems) && `align ${s.alignItems}`].filter(Boolean).join(", ") : grid && `grid ${columns(s.gridTemplateColumns)} col`,
    raio: s.borderRadius,
    borda: s.border,
    // o Tailwind compõe a sombra com camadas vazias
    sombra: s.boxShadow?.replace(/rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?/g, "").replace(/, $/, ""),
    larguraMaxima: s.maxWidth,
    posicao: s.position !== "relative" && s.position,
  };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => typeof e[1] === "string" && !isNoise(e[1])));
}

/** O que muda do mobile para o desktop. */
function changes(m: RawNode | undefined, d: RawNode | undefined, mobile: Box | "oculto", desktop: Box | "oculto"): string[] {
  if (mobile === "oculto" && desktop === "oculto") return ["oculto nas duas larguras"];
  if (mobile === "oculto") return ["só aparece no desktop"];
  if (desktop === "oculto") return ["só aparece no mobile"];
  const out: string[] = [];
  const diff = (label: string, a = "", b = "") => a !== b && out.push(`${label}: ${a} → ${b}`);
  if (Math.abs(mobile.larguraPct - desktop.larguraPct) > 2) diff("largura", `${mobile.larguraPct}% da tela`, `${desktop.larguraPct}%`);
  diff("display", m!.style.display, d!.style.display);
  if (m!.style.display?.includes("flex")) diff("direção", m!.style.flexDirection, d!.style.flexDirection);
  if (columns(m!.style.gridTemplateColumns) !== columns(d!.style.gridTemplateColumns)) diff("colunas", String(columns(m!.style.gridTemplateColumns)), String(columns(d!.style.gridTemplateColumns)));
  diff("fonte", m!.style.fontSize, d!.style.fontSize);
  diff("padding", m!.style.padding, d!.style.padding);
  return out;
}

function tokens({ nodes, vars }: RawMeasure): Mapping["tokens"] {
  const visible = nodes.filter((n) => n.rect);
  const colors = new Map<string, { uso: Set<string>; vezes: number }>();
  const useColor = (valor: string | undefined, uso: string) => {
    if (!valor?.startsWith("#")) return;
    const c = colors.get(valor) ?? { uso: new Set<string>(), vezes: 0 };
    c.uso.add(uso);
    c.vezes++;
    colors.set(valor, c);
  };
  for (const n of visible) {
    useColor(n.style.background, "fundo");
    if (n.text) useColor(n.style.color, "texto");
    useColor(n.style.border?.split(" ").pop(), "borda");
  }
  const sizes = (keys: string[], from = visible) => {
    const values = from.flatMap((n) => keys.flatMap((k) => (n.style[k] ?? "").split(" "))).filter((v) => /^[\d.]+(px|%)$/.test(v) && parseFloat(v) > 0);
    return [...new Set(values)].sort((a, b) => parseFloat(a) - parseFloat(b));
  };
  const withText = visible.filter((n) => n.text);
  const names = Object.entries(vars).slice(0, MAX_VARS);
  return {
    cores: [...colors].map(([valor, c]) => ({ valor, uso: [...c.uso], vezes: c.vezes })).sort((a, b) => b.vezes - a.vezes),
    espacamentos: sizes(["padding", "margin", "gap"]).filter((v) => Number.isInteger(parseFloat(v)) && parseFloat(v) <= 160),
    raios: sizes(["borderRadius"]),
    fontes: [...new Set(withText.map((n) => n.style.fontFamily).filter(Boolean))],
    tamanhosDeFonte: sizes(["fontSize"], withText),
    ...(names.length ? { variaveis: Object.fromEntries(names) } : {}),
  };
}

/** Monta o mapeamento a partir da mesma página medida em largura de celular e de computador. */
export function buildMapping(tipo: WebProject["kind"], mobile: RawMeasure, desktop: RawMeasure): Mapping {
  const wide = new Map(desktop.nodes.map((n) => [n.path, n]));
  const narrow = new Set(mobile.nodes.map((n) => n.path));
  const all = [...mobile.nodes, ...desktop.nodes.filter((n) => !narrow.has(n.path))];
  const level = new Map<string, number>();
  const skipped = new Set<string>();
  const groups = new Map<string, MappedComponent>();
  const componentes: MappedComponent[] = [];
  let omitted = 0;
  for (const n of all) {
    const parent = parentOf(n.path);
    if (skipped.has(parent)) {
      skipped.add(n.path); // dentro de uma repetição já descrita
      continue;
    }
    const depth = level.get(parent) ?? 0;
    level.set(n.path, depth);
    if (!isComponent(n)) continue;
    level.set(n.path, depth + 1);
    const nome = nameOf(n);
    const estilo = styleOf(n);
    const key = [parent, nome, n.tag, estilo.fundo, estilo.cor, estilo.raio].join("|");
    const text = n.text || n.label;
    const same = groups.get(key);
    if (same) {
      same.quantidade = (same.quantidade ?? 1) + 1;
      if (text && same.textos && same.textos.length < 5 && !same.textos.includes(text)) same.textos.push(text);
      skipped.add(n.path);
      continue;
    }
    if (componentes.length >= MAX_COMPONENTS) {
      omitted++;
      continue;
    }
    const m = narrow.has(n.path) ? n : undefined;
    const d = wide.get(n.path);
    const [mb, db] = [box(m, mobile), box(d, desktop)];
    const responsivo = changes(m, d, mb, db);
    const item: MappedComponent = { nome, elemento: elementOf(n), nivel: depth, ...(text ? { textos: [text] } : {}), mobile: mb, desktop: db, estilo, ...(responsivo.length ? { responsivo } : {}) };
    groups.set(key, item);
    componentes.push(item);
  }

  const rules = new Map<string, Set<string>>();
  for (const { condition, rule } of desktop.media) rules.set(condition, (rules.get(condition) ?? new Set()).add(rule));
  const screen = (m: RawMeasure) => ({ largura: m.width, altura: m.viewportHeight, alturaDaPagina: m.pageHeight });
  return {
    titulo: desktop.title || "Sem título",
    tipo,
    telas: { mobile: screen(mobile), desktop: screen(desktop) },
    componentes,
    ...(omitted ? { componentesOmitidos: omitted } : {}),
    tokens: tokens(desktop),
    responsividade: [...rules].map(([condicao, r]) => ({ condicao, regras: [...r] })),
  };
}

const cell = (s: string) => s.replace(/\|/g, "\\|");
const size = (b: Box | "oculto") => (b === "oculto" ? "oculto" : `${b.w}×${b.h} px (${b.larguraPct}% da largura)`);

export function mappingMarkdown(m: Mapping): string {
  const { mobile, desktop } = m.telas;
  return [
    `# Mapeamento: ${m.titulo}`,
    `Medido em ${mobile.largura}×${mobile.altura} (mobile) e ${desktop.largura}×${desktop.altura} (desktop).`,
    `## Componentes`,
    `| Componente | Elemento | Mobile | Desktop | Estilo |\n|---|---|---|---|---|\n${m.componentes
      .map((c) => `| ${"↳ ".repeat(Math.min(c.nivel, 4))}${c.nome}${c.quantidade ? ` ×${c.quantidade}` : ""}${c.textos ? ` (${cell(c.textos.join(", "))})` : ""} | ${c.elemento} | ${size(c.mobile)} | ${size(c.desktop)} | ${cell(Object.entries(c.estilo).map(([k, v]) => `${k}: ${v}`).join("; "))} |`)
      .join("\n")}${m.componentesOmitidos ? `\n\nMais ${m.componentesOmitidos} elementos não listados.` : ""}`,
    `## Cores e espaçamentos`,
    [
      ...m.tokens.cores.map((c) => `- ${c.valor}: ${c.uso.join(", ")} (${c.vezes}×)`),
      `- Espaçamentos: ${m.tokens.espacamentos.join(", ") || "nenhum"}`,
      `- Raios: ${m.tokens.raios.join(", ") || "nenhum"}`,
      `- Fontes: ${m.tokens.fontes.join(" / ") || "padrão"}`,
      `- Tamanhos de fonte: ${m.tokens.tamanhosDeFonte.join(", ")}`,
      ...Object.entries(m.tokens.variaveis ?? {}).map(([k, v]) => `- \`${k}\`: ${v}`),
    ].join("\n"),
    `## Responsividade`,
    [
      ...m.responsividade.map((r) => `- \`@media ${r.condicao}\`\n${r.regras.map((x) => `  - \`${x}\``).join("\n")}`),
      ...m.componentes.filter((c) => c.responsivo).map((c) => `- ${c.nome}: ${c.responsivo!.join("; ")}`),
    ].join("\n") || "Sem mudanças entre mobile e desktop.",
  ].join("\n\n");
}

/** Prompt de clonagem, mapeamento e código, prontos para colar no Arena. */
export function arenaPackage(project: WebProject, mapping: Mapping | null, problem = ""): string {
  const longest = Math.max(2, ...project.files.flatMap((f) => (f.code.match(/`{3,}/g) ?? []).map((x) => x.length)));
  const fence = "`".repeat(longest + 1);
  return [
    `Recrie a interface abaixo com a maior fidelidade possível (90 a 100%) em ${project.kind === "react" ? "React" : "HTML, CSS e JavaScript"}.`,
    [
      "Regras:",
      "- O código em “Código de referência” é a fonte de verdade para estrutura, textos e comportamento.",
      ...(mapping
        ? [
            "- O JSON em “Mapeamento” traz as medidas reais da página renderizada. Use-o para conferir proporções, cores, espaçamentos e raios.",
            `- Mantenha os nomes dos componentes e reproduza a página em ${mapping.telas.mobile.largura}px e em ${mapping.telas.desktop.largura}px de largura, com as regras de responsividade listadas.`,
          ]
        : []),
      "- Não mude o layout, não acrescente cores nem seções e não use dados ou botões sem função.",
      "- Entregue o código completo, e compare o resultado com o mapeamento antes de terminar.",
    ].join("\n"),
    `## Mapeamento\n\n${mapping ? `${fence}json\n${JSON.stringify(mapping, null, 2)}\n${fence}` : `Não foi possível medir a página${problem ? `: ${problem}` : ""}. Use o código como referência.`}`,
    `## Código de referência\n\n${project.files.map((f) => `**${f.name}**\n\n${fence}${f.lang}\n${f.code}\n${fence}`).join("\n\n")}`,
  ].join("\n\n");
}
