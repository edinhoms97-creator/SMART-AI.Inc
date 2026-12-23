import { Capacitor, registerPlugin } from "@capacitor/core";
import { toBase64 } from "./base64";

const Files = registerPlugin<{ save(o: { data: string; name: string; type: string; gallery: boolean }): Promise<void>; copyImage(o: { data: string; text: string }): Promise<void> }>("Files");

/** Android: a WebView não põe imagens na área de transferência. */
export const copyNativeImage = async (png: Blob, text: string) => Files.copyImage({ data: await toBase64(png), text });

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
