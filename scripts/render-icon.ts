// Run on macOS with `hutch scripts/render-icon.ts`.
import { $ } from "bun";
import { resolve } from "node:path";

const assets = resolve(import.meta.dir, "../assets");
await $`mkdir -p ${assets}/icon.iconset`;
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale;
    const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
    await $`sips -s format png -z ${pixels} ${pixels} ${assets}/icon.svg --out ${assets}/icon.iconset/${name}`.quiet();
  }
}
