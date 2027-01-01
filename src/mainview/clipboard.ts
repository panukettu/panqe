import { maxImageBytes } from "../shared/pasted-image";

/** Leave mixed text/image pastes to the editor's normal text handler. */
export function clipboardImage(
  data: { files: ArrayLike<File>; getData?: (type: string) => string } | null,
) {
  if (!data || data.getData?.("text/plain")) return;
  return Array.from(data.files).find((file) => /^image\/(png|jpeg|gif|webp)$/.test(file.type));
}

export async function readClipboardImage(file: File) {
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
  return { url, width: image.naturalWidth, height: image.naturalHeight };
}

/**
 * Copy `text` to the system clipboard, falling back to execCommand for WKWebView
 * contexts where navigator.clipboard may be unavailable on custom schemes.
 */
export const copyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  (document.querySelector("dialog[open]") ?? document.body).append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    area.remove();
    previous?.focus?.();
  }
  return ok;
};
