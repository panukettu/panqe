import { maxImageBytes } from "../shared/pasted-image";
import { rpc } from "./rpc";

export async function saveClipboardImage(path: string, file: File) {
  if (file.size > maxImageBytes) throw new Error("Paste an image smaller than 8 MB.");
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = url;
  await image.decode();
  const name = await rpc.request.savePastedImage(
    { path, url, width: image.naturalWidth, height: image.naturalHeight },
    { maxRequestTime: 60000 },
  );
  return "![Screenshot](" + name + ")";
}
