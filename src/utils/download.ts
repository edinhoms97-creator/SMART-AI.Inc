import { Capacitor, registerPlugin } from "@capacitor/core";

const Gallery = registerPlugin<{ save(o: { data: string; name: string; type: string }): Promise<void> }>("Gallery");

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Salva na galeria no Android, ou baixa pelo navegador. Devolve a mensagem para o usuário. */
export async function downloadImage(blob: Blob): Promise<string> {
  const ext = blob.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\+.*/, "") || "png";
  const name = `assistente-ia-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.${ext}`;
  if (Capacitor.isNativePlatform()) {
    await Gallery.save({ data: await toBase64(blob), name, type: blob.type });
    return "Imagem salva na galeria";
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "Imagem baixada";
}
