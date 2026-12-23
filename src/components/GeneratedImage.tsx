import { useEffect, useState } from "react";
import { downloadImage } from "../utils/download";
import { readImage } from "../utils/imageStore";
import { DownloadIcon } from "./icons";
import { Chip } from "./ui";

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

  if (image === "ausente") return <p className="text-[12px] text-[#d99a86]">A imagem não está mais neste aparelho.</p>;
  if (!image) return <div className="aspect-square w-full animate-pulse rounded-[10px] bg-white/[0.06]" />;
  return (
    <figure>
      <img src={image.url} alt={alt} className="w-full rounded-[10px] border border-white/[0.1]" />
      <figcaption className="mt-[7px] flex">
        <Chip icon={<DownloadIcon size={11} />} onClick={() => void downloadImage(image.blob).then(onSaved, (e) => onSaved(e instanceof Error ? e.message : "Não foi possível salvar"))}>
          Salvar imagem
        </Chip>
      </figcaption>
    </figure>
  );
}
