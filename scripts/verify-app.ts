import { mkdir, cp } from "node:fs/promises";
import { resolve, join } from "node:path";
import { strict as assert } from "node:assert";
const output = resolve(`reports/app-check-${Date.now()}`);
await mkdir(output, { recursive: true });
const env = {
  ...process.env,
  PANQE_APP_CHECK: "1",
  PANQE_CHECK_DISCARD: process.argv.includes("--discard") ? "1" : "0",
  PANQE_BENCH_ID: String(Date.now()),
  PANQE_CHECK_OUTPUT: output,
};
const build = Bun.spawn(["hutch", "electrobun", "build", "--env=dev"], {
  env,
  stdout: "inherit",
  stderr: "inherit",
});
assert.equal(await build.exited, 0);
const app = join(output, "panqe-check.app");
await cp("build/dev-macos-arm64/panqe-check-dev.app", app, { recursive: true });
const launcher = Bun.spawn([join(app, "Contents/MacOS/launcher")], {
  env,
  stdout: Bun.file(join(output, "app.log")),
  stderr: Bun.file(join(output, "errors.log")),
});
const timeout = setTimeout(() => {
  console.error(`App check timed out. Inspect ${output}`);
  launcher.kill();
}, 60_000);
try {
  await launcher.exited;
  const result = await Bun.file(join(output, "result.json")).json();
  console.log(JSON.stringify({ output, ...result }, null, 2));
  assert.equal(result.error, undefined);
  assert.equal(result.saved, !process.argv.includes("--discard"));
  assert.equal(result.discarded, process.argv.includes("--discard"));
} finally {
  clearTimeout(timeout);
}
