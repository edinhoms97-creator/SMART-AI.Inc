import { createContext, memo, useContext, useMemo, type ComponentProps } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { fenceClosed, parseInfo, safePath } from "../files/info";
import { CodeBlock, CopyBalloon, FileRow } from "./AnswerFiles";

interface Source {
  text: string;
  pending: boolean;
  onNotice: (message: string) => void;
}

const SourceContext = createContext<Source>({ text: "", pending: false, onNotice: () => undefined });

/** Bloco cercado: balão de copiar, arquivo para baixar ou código. */
function Fence({ node, children }: ComponentProps<"pre"> & ExtraProps) {
  const { text, pending, onNotice } = useContext(SourceContext);
  const code = node?.children[0];
  if (code?.type !== "element" || !node?.position) return <pre>{children}</pre>;
  const first = code.children[0];
  const content = first?.type === "text" ? first.value.replace(/\n$/, "") : "";
  const word = [code.properties.className ?? []].flat().join(" ").replace(/^language-/, "");
  const info = parseInfo([word, (code.data as { meta?: string } | undefined)?.meta].filter(Boolean).join(" "));
  if (info.copy) return <CopyBalloon text={content} />;
  if (!info.file) return <CodeBlock lang={info.lang} code={content} />;
  const closed = fenceClosed(text.slice(node.position.start.offset, node.position.end.offset));
  return <FileRow name={safePath(info.file)} content={content} incomplete={!closed} pending={pending} onNotice={onNotice} />;
}

const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // imagens remotas citadas pelo modelo poderiam vazar dados da conversa na URL
  img: ({ alt }) => <span>[imagem: {alt}]</span>,
  pre: Fence,
};

/** Renderiza a resposta do modelo. HTML embutido é ignorado, nunca executado. */
export const Markdown = memo(function Markdown({ text, pending = false, onNotice }: { text: string; pending?: boolean; onNotice: (message: string) => void }) {
  const source = useMemo(() => ({ text, pending, onNotice }), [text, pending, onNotice]);
  return (
    <SourceContext.Provider value={source}>
      <div className="md">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
          {text}
        </ReactMarkdown>
      </div>
    </SourceContext.Provider>
  );
});
