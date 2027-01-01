import { readClipboardImage } from "./clipboard";
import { rpc } from "./rpc";

export async function saveClipboardImage(path: string, file: File) {
  const image = await readClipboardImage(file);
  const name = await rpc.request.savePastedImage({ path, ...image }, { maxRequestTime: 60000 });
  return "![Screenshot](" + name + ")";
}
