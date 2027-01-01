/** Store the original raster inside a text SVG so sync and task copies remain lossless. */
export const maxImageBytes = 8 * 1024 * 1024;
export const pastedName = /^panqe-image-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.svg$/;
export const validImage = (url: string) =>
  url.length <= Math.ceil(maxImageBytes / 3) * 4 + 32 &&
  /^data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(url);

export function imageSvg(url: string, width: number, height: number) {
  if (
    !validImage(url) ||
    ![width, height].every((x) => Number.isSafeInteger(x) && x > 0 && x <= 65535)
  )
    throw new Error("Unsupported or oversized clipboard image");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="100%" height="100%" href="${url}"/></svg>`;
}

// Never mount file markup in the webview. Only the original raster can be previewed.
export function readPastedImage(svg: string) {
  const match = /<image width="100%" height="100%" href="([^"]+)"/.exec(svg);
  if (!match || !validImage(match[1]!)) throw new Error("Invalid pasted image");
  return match[1]!;
}
