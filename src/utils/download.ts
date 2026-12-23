import { Capacitor, registerPlugin } from "@capacitor/core";

const Files = registerPlugin<{ save(o: { data: string; name: string; type: string; gallery: boolean }): Promise<void> }>("Files");

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");

async function save(blob: Blob, name: string, gallery: boolean) {
  if (Capacitor.isNativePlatform()) return Files.save({ data: await toBase64(blob), name, type: blob.type, gallery });
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Salva na galeria no Android, ou baixa pelo navegador. Devolve a mensagem para o usuário. */
export async function saveImage(blob: Blob): Promise<string> {
  const ext = blob.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\+.*/, "") || "png";
  await save(blob, `neura-ai-${stamp()}.${ext}`, true);
  return Capacitor.isNativePlatform() ? "Imagem salva na galeria" : "Imagem baixada";
}

/** Salva em Downloads/Neura AI no Android, ou baixa pelo navegador. */
export async function saveFile(blob: Blob, name: string): Promise<string> {
  await save(blob, name, false);
  return Capacitor.isNativePlatform() ? "Salvo em Downloads/Neura AI" : "Arquivo baixado";
}
