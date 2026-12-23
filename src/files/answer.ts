import { codeBlocks, webProject } from "../web/project";
import { baseName, parseInfo, safePath } from "./info";

export interface AnswerFile {
  name: string;
  content: string;
  zip?: string;
  /** Mostrado no card de preview, e não no meio do texto. */
  web: boolean;
}

export interface AnswerZip {
  name: string;
  files: AnswerFile[];
}

/** Arquivos completos de uma resposta: os que a IA nomeou e os do card de preview. */
export function answerFiles(text: string): { files: AnswerFile[]; zips: AnswerZip[] } {
  const project = webProject(text);
  const files: AnswerFile[] = [];
  const taken = new Set<string>();
  for (const { info, code } of codeBlocks(text)) {
    const { file, zip } = parseInfo(info);
    const web = project?.files.find((f) => f.code === code);
    const wanted = file ?? web?.name;
    if (!wanted) continue;
    const path = safePath(wanted);
    let name = path;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = path.replace(/(\.[^./]+)?$/, `-${i}$1`);
    taken.add(name.toLowerCase());
    files.push({ name, content: code, zip, web: !!web });
  }
  const names = [...new Set(files.flatMap((f) => f.zip ?? []))];
  const zipName = (n: string) => baseName(n).replace(/(\.zip)?$/i, ".zip");
  const zips = names.length ? names.map((n) => ({ name: zipName(n), files: files.filter((f) => f.zip === n) })) : files.length > 1 ? [{ name: "arquivos.zip", files }] : [];
  return { files, zips };
}
