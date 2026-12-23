const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Busca sem diferenciar maiúsculas nem acentos. */
export const matches = (query: string, ...texts: (string | undefined)[]) => texts.some((t) => t && fold(t).includes(fold(query.trim())));
