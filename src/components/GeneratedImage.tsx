import { useEffect, useState } from "react";
import { convertImage, type RasterType } from "../files/raster";
import { saveImage } from "../utils/download";
import { readImage } from "../utils/imageStore";
import { DownloadIcon } from "./icons";
import { Chip } from "./ui";

const FORMATS: { type: RasterType; mime: string }[] = [
  { type: "png", mime: "image/png" },
  { type: "jpg", mime: "image/jpeg" },
  { type: "webp", mime: "image/webp" },
];

export function GeneratedImage({ id, alt, onSaved }: { id: string; alt: string; onSaved: (message: string) => void }) {
  const [image, setImage] = useState<{ blob: Blob; url: string } | "ausente" | null>(null);
  useEffect(() => {
    let url = "";
    let alive = true;
    readImage(id).then(
      (blob) => {
        if (!alive) return;
        if (!blob) return setImage("ausente");
        url = URL.createObjectURL(blob);
        setImage({ blob, url });
      },
      () => alive && setImage("ausente")
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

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
