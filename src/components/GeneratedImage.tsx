import { useEffect, useState } from "react";
import { convertImage, type RasterType } from "../files/raster";
import { saveFile, saveImage } from "../utils/download";
import { readImage } from "../utils/imageStore";
import { DownloadIcon } from "./icons";
import { Chip } from "./ui";

const FORMATS: { type: RasterType; mime: string }[] = [
  { type: "png", mime: "image/png" },
  { type: "jpg", mime: "image/jpeg" },
  { type: "webp", mime: "image/webp" },
];

type Loaded = { blob: Blob; url: string };

/** Mídia guardada no aparelho; null enquanto carrega. */
function useBlob(id: string) {
  const [state, setState] = useState<Loaded | "ausente" | null>(null);
  useEffect(() => {
    let url = "";
    let alive = true;
    readImage(id).then(
      (blob) => {
        if (!alive) return;
        if (!blob) return setState("ausente");
        url = URL.createObjectURL(blob);
        setState({ blob, url });
      },
      () => alive && setState("ausente")
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return state;
}

const MEDIA = { video: { name: "video", save: "Salvar vídeo", gone: "O vídeo não está mais neste aparelho." }, audio: { name: "voz", save: "Salvar áudio", gone: "O áudio não está mais neste aparelho." } };

export function GeneratedMedia({ id, kind, onSaved }: { id: string; kind: "video" | "audio"; onSaved: (message: string) => void }) {
  const media = useBlob(id);
  const t = MEDIA[kind];
  if (media === "ausente") return <p className="mt-2 text-[12px] text-[#d99a86]">{t.gone}</p>;
  if (!media) return <div className={kind === "video" ? "mt-2 aspect-video w-full animate-pulse rounded-[10px] bg-white/[0.06]" : "mt-2 h-[40px] w-full animate-pulse rounded-full bg-white/[0.06]"} />;
  const ext = media.blob.type.split("/")[1]?.replace("mpeg", "mp3").replace("quicktime", "mov").replace(/^x-|;.*/g, "") || (kind === "video" ? "mp4" : "wav");
  return (
    <figure className="mt-[10px]">
      {kind === "video" ? <video src={media.url} controls playsInline className="w-full rounded-[10px] border border-white/[0.1]" /> : <audio src={media.url} controls className="h-[40px] w-full" />}
      <figcaption className="mt-[7px] flex">
        <Chip icon={<DownloadIcon size={11} />} onClick={() => void saveFile(media.blob, `neura-ai-${t.name}-${id}.${ext}`).then(onSaved, (e) => onSaved(e instanceof Error ? e.message : "Não foi possível salvar"))}>
          {t.save}
        </Chip>
      </figcaption>
    </figure>
  );
}

export function GeneratedImage({ id, alt, onSaved }: { id: string; alt: string; onSaved: (message: string) => void }) {
  const image = useBlob(id);

  const save = (type?: RasterType) => {
    if (!image || image === "ausente") return;
    (type ? convertImage(image.blob, type) : Promise.resolve(image.blob)).then(saveImage).then(onSaved, (e) => onSaved(e instanceof Error ? e.message : "Não foi possível salvar"));
  };

  if (image === "ausente") return <p className="text-[12px] text-[#d99a86]">A imagem não está mais neste aparelho.</p>;
  if (!image) return <div className="aspect-square w-full animate-pulse rounded-[10px] bg-white/[0.06]" />;
  return (
    <figure>
      <img src={image.url} alt={alt} className="w-full rounded-[10px] border border-white/[0.1]" />
      <figcaption className="mt-[7px] flex flex-wrap gap-[6px]">
        <Chip icon={<DownloadIcon size={11} />} onClick={() => save()}>
          Salvar imagem
        </Chip>
        {FORMATS.filter((f) => f.mime !== image.blob.type).map((f) => (
          <Chip key={f.type} label={`Salvar em ${f.type.toUpperCase()}`} onClick={() => save(f.type)}>
            {f.type.toUpperCase()}
          </Chip>
        ))}
      </figcaption>
    </figure>
  );
}
