import { checkReport } from "../test/report-view";
import { checkTable, checkJsonTable, checkPromptAndPaste } from "../test/document-tools-view";
import { mkdir, unlink, rmdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { strict as assert } from "node:assert";
import Electrobun, { BrowserView, BrowserWindow, Updater, Utils } from "electrobun/main";
import { cliSocketPath } from "../src/bun/cli-server";
import { dialogs } from "../src/bun/dialogs";
import { cls, sel, send } from "../src/bun/objc";
import { THEME_IDS } from "../src/shared/themes";
import type { CloseChoice } from "../src/shared/types";
import { checkConnectors } from "../test/sketch-connector-flow";
import { checkHttpPlayground } from "../test/http-playground";
import { checkMemory } from "../test/memory-view";
import { checkSketchPanels } from "../test/sketch-panels";
import { checkTemplates } from "../test/task-template-flow";

const output = process.env["PANQE_CHECK_OUTPUT"];
if (!output) throw new Error("Use scripts/verify-app.ts");
const scratch = join(output, "scratch.ts");
const settingsPath = join(Utils.paths.userData, "settings.json");
// Keep the check's settings in its own data folder, never ~/.config/panqe or a PANQE_HOME.
process.env["PANQE_HOME"] = Utils.paths.userData;
process.env["PANQE_LSP_HIDDEN_MS"] = "1500";
const initial = "const original = 1;\n";
const edited =
  "process.on('SIGTERM', () => {}); console.log('run active ' + process.pid); setTimeout(() => process.exit(), 30000);\n";
let runPid: number | undefined;
await mkdir(Utils.paths.userData, { recursive: true });
// Leave the user's running copy of panqe in control of its normal shortcut.
await Bun.write(
  join(Utils.paths.userData, "keybindings.json"),
  JSON.stringify({
    "window.toggle": "Shift+Ctrl+Opt+Cmd+F17",
    "app.checkUpdates": "Cmd+Shift+U",
    "file.rename": "Cmd+Shift+R",
  }),
);
await Bun.write(scratch, initial);
await Bun.write(join(output, "listed.http"), "### a\nGET /stored\n### b\nPOST /unopened");
await Bun.write(
  settingsPath,
  JSON.stringify({
    local: { workingDirectory: output, defaultFilename: "scratch.ts" },
    // Exercise navigation from the first palette item as well as the default theme.
    theme: process.env["PANQE_CHECK_DISCARD"] === "1" ? THEME_IDS[0] : undefined,
    autoSave: false,
    autoUpdate: false,
  }),
);
let choice: CloseChoice = "cancel";
const prompts: string[][] = [];
dialogs.confirmClose = async (paths) => {
  prompts.push(paths);
  return choice;
};

const callbacks = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
const secret = crypto.randomUUID();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const path = new URL(request.url).pathname.split("/");
    if (path[1] !== secret) return new Response(null, { status: 404 });
    const callback = callbacks.get(path[2] ?? "");
    const result = await request.json();
    if (result.error) callback?.reject(new Error(result.error));
    else callback?.resolve(result.value);
    return new Response("ok", { headers });
  },
});
const app = await import("../src/bun/index");
const view = BrowserView.getAll()[0];
if (!view) throw new Error("No app view");
const evaluate = async (body: string) => {
  const id = crypto.randomUUID();
  const callback = Promise.withResolvers<unknown>();
  callbacks.set(id, callback);
  const timer = setTimeout(
    () => callback.reject(new Error(`View check timed out: ${body}`)),
    15_000,
  );
  view.executeJavascript(`(async () => {
    let result;
    try { result = { value: await (async () => {
      const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
      const wait = async predicate => { for (let i = 0; i < 200; i++) { if (predicate()) return; await delay(25); } throw new Error('View condition timed out ' + predicate); };
      await wait(() => window.panqeEditor);
      const view = () => window.panqeEditor.view;
      const editor = {
        getValue: () => view().state.doc.toString(),
        setValue: (text) => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text }, userEvent: 'input' }),
        insertAtStart: (text) => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input' }),
        focus: () => view().focus(),
        path: () => window.panqeEditor.path(),
        readOnly: () => view().state.readOnly,
        select: (at) => view().dispatch({ selection: { anchor: at } }),
        key: (init) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })),
      };
      ${body}
    })() }; } catch (error) { result = { error: String(error) }; }
    await fetch(${JSON.stringify(`http://127.0.0.1:${server.port}/${secret}/${id}`)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) });
  })()`);
  try {
    return await callback.promise;
  } finally {
    clearTimeout(timer);
    callbacks.delete(id);
  }
};
const waitUntil = async (predicate: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await Bun.sleep(25);
  }
  throw new Error("Native condition timed out");
};
const checks: string[] = [];
let successfulExit = false;
Electrobun.events.on(
  "before-quit",
  (event: ReturnType<typeof Electrobun.events.events.app.beforeQuit>) => {
    if (successfulExit && event.response?.allow) {
      assert.equal(readFileSync(scratch, "utf8"), choice === "save" ? edited : initial);
      const pid = runPid;
      if (pid !== undefined) assert.throws(() => process.kill(pid, 0), /ESRCH/);
      writeFileSync(
        join(output, "result.json"),
        JSON.stringify(
          {
            checks,
            saved: choice === "save",
            discarded: choice === "discard",
            prompts: prompts.length,
          },
          null,
          2,
        ),
      );
    }
  },
);
try {
  await Bun.sleep(1000);
  assert.equal(await evaluate("return editor.getValue();"), initial);
  await evaluate(
    `editor.setValue('saved by shortcut'); editor.focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'s', code:'KeyS', keyCode:83, metaKey:true, bubbles:true, cancelable:true })); return true;`,
  );
  await waitUntil(() => readFileSync(scratch, "utf8") === "saved by shortcut");
  await evaluate(
    `editor.setValue(${JSON.stringify(initial)}); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'s', code:'KeyS', keyCode:83, metaKey:true, bubbles:true, cancelable:true })); return true;`,
  );
  await waitUntil(() => readFileSync(scratch, "utf8") === initial);
  checks.push("Cmd+S saves through the actual editor keybinding and RPC");
  await evaluate(checkSketchPanels);
  checks.push("Sketch panel sizing, scrolling and collapsed undo and redo");
  await evaluate(checkConnectors);
  checks.push("Arrows attach to shapes, follow a drag live, and survive undo, redo and erase");
  await evaluate(checkTemplates);
  checks.push("A task saved as a template becomes a new task with unchecked boxes");
  // Exercise the socket, webview switch, and actual save against a file outside the workspace.
  const cwd = Utils.paths.userData;
  const socket = cliSocketPath(
    cwd,
    process.getuid?.() ?? 0,
    (await Updater.getLocalInfo()).channel,
  );
  const script = join(dirname(process.execPath), "../Resources/app/cli/panqe.ts");
  await waitUntil(() => existsSync(socket));
  const command = async (...args: string[]) => {
    const cli = Bun.spawn([process.execPath, script, ...args], {
      cwd,
      env: { ...process.env, PANQE_SOCKET: socket, PANQE_APP: "" },
      stderr: "pipe",
    });
    const output = await new Response(cli.stdout).text();
    assert.equal(await cli.exited, 0, await new Response(cli.stderr).text());
    return output;
  };
  const open = (path: string) => command("-o", path);
  await writeFile(join(cwd, "data.csv"), "letter\nz\na");
  await open("./data.csv");
  assert.equal(await evaluate(checkTable), 'letter\nz\n"a,b"');
  await waitUntil(() => readFileSync(join(cwd, "data.csv"), "utf8") === 'letter\nz\n"a,b"');
  await writeFile(join(cwd, "data.json"), "[1]");
  await open("./data.json");
  await evaluate(checkJsonTable);
  await waitUntil(() => readFileSync(join(cwd, "data.json"), "utf8") === "[4]");
  await writeFile(join(cwd, "prompt.md"), "{{name}} {{ name }}\n");
  await open("./prompt.md");
  const linked = String(await evaluate(checkPromptAndPaste));
  await waitUntil(() => readFileSync(join(cwd, "prompt.md"), "utf8") === linked);
  assert.ok(existsSync(join(cwd, linked.split("](")[1]!.slice(0, -1))));
  checks.push("Table edits, reusable prompts and pasted Markdown image previews");
  await checkHttpPlayground(cwd, output, open, command, evaluate, waitUntil);
  checks.push(
    "HTTP keeps shared settings, request bodies, credentials and concurrent responses separate",
  );
  const external = join(cwd, "package.json");
  await writeFile(external, "{}");
  await open("./package.json");
  assert.equal(await evaluate("return editor.path();"), external);
  assert.equal(await evaluate("return editor.getValue();"), "{}");
  await evaluate(`
    editor.setValue('{"edited":true}');
    editor.focus();
    editor.key({ key: 's', code: 'KeyS', keyCode: 83, metaKey: true });
    return true;
  `);
  await waitUntil(() => readFileSync(external, "utf8") === '{"edited":true}');
  assert.equal(await Bun.file(join(output, "package.json")).exists(), false);
  await evaluate(`
    document.querySelector('.cog').click();
    await wait(() => editor.path().endsWith('/settings.json'));
    document.querySelector('.cog').click();
    await wait(() => editor.path() === ${JSON.stringify(external)});
    return true;
  `);
  await open("tasks/example/example.md");
  assert.equal(
    await evaluate(`
    editor.focus();
    editor.key({ key: 'w', code: 'KeyW', keyCode: 87, metaKey: true });
    await wait(() => editor.path() === ${JSON.stringify(external)});
    return editor.getValue();
  `),
    '{"edited":true}',
  );
  assert.equal(
    await evaluate(`
    editor.focus();
    editor.key({ key: 'R', code: 'KeyR', keyCode: 82, metaKey: true, shiftKey: true });
    await wait(() => document.activeElement?.matches('input.palette-input'));
    const name = document.activeElement.value;
    editor.key({ key: 'Escape', code: 'Escape', keyCode: 27 });
    return name;
  `),
    "package.json",
  );
  await open("./settings.json");
  assert.equal(
    await evaluate("return document.querySelector('.config-label')?.textContent;"),
    "config",
  );
  await evaluate(`
    document.querySelector('.cog').click();
    await wait(() => editor.path() === ${JSON.stringify(external)});
    return true;
  `);
  await command("mkdir", "cli-test");
  assert.ok(existsSync(join(output, "cli-test")));
  assert.ok((await command("ls")).split("\n").includes("cli-test/"));
  await command("rm", "-r", "cli-test");
  assert.ok(!existsSync(join(output, "cli-test")));
  await writeFile(
    join(cwd, "scratch.md"),
    [
      "```ts",
      'import { test, expect } from "bun:test";',
      'import { Database } from "bun:sqlite";',
      'import { readFileSync } from "node:fs";',
      'import { join } from "path";',
      'const db = new Database(":memory:");',
      'const data: Buffer = readFileSync(join(process.cwd(), "data"));',
      'test("version", () => { expect(Bun.version).toBeString(); });',
      "```",
    ].join("\n"),
  );
  await open("./scratch.md");
  await evaluate(`
    editor.focus();
    editor.key({ key: 'K', code: 'KeyK', keyCode: 75, metaKey: true, shiftKey: true });
    await wait(() => document.body.textContent.includes('check passed'));
    return true;
  `);
  checks.push("Cmd+Shift+K checks Bun and Node built-ins in Markdown outside a project");
  // Check real preview widgets without replacing the user's clipboard.
  assert.equal(
    await evaluate(`
      const original = editor.getValue();
      editor.select(original.indexOf("import"));
      editor.focus();
      editor.key({ key: 'V', code: 'KeyV', keyCode: 86, metaKey: true, shiftKey: true });
      await wait(() => document.querySelector('.preview-full .md-code-language'));
      const header = document.querySelector('.md-code-header');
      if (header.querySelector('.md-code-language').textContent !== 'ts' ||
          !header.querySelector('.md-run-button')) throw new Error('Missing TS controls');
      const copy = async () => {
        let copied;
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: { writeText: async text => { copied = text; } },
        });
        try {
          document.querySelector('.preview .md-copy-button').click();
          await wait(() => copied !== undefined);
          return copied;
        } finally {
          delete navigator.clipboard;
        }
      };
      if (await copy() !== original.split('\\n').slice(1, -1).join('\\n'))
        throw new Error('Incorrect fence contents');
      document.querySelector('.preview-header [title="switch to split editor + preview"]').click();
      await wait(() => document.querySelector('.preview:not(.preview-full) .md-copy-button'));
      editor.setValue('~~~sh\\n  echo updated\\n~~~');
      await wait(() => document.querySelector('.md-code-header')?.textContent.includes('sh'));
      if (document.querySelector('.md-run-button') || await copy() !== '  echo updated')
        throw new Error('Stale split preview controls');
      editor.focus();
      editor.key({ key: 'z', code: 'KeyZ', keyCode: 90, metaKey: true });
      await wait(() => document.querySelector('.md-run-button') && editor.getValue() === original);
      document.querySelector('.preview-header [aria-label="close preview"]').click();
      await wait(() => !document.querySelector('.preview'));
      return editor.getValue() === original;
    `),
    true,
  );
  checks.push(
    "Full and split Markdown previews copy the current code and offer run only for JS/TS",
  );
  await checkReport(output, open, evaluate);
  checks.push("An explicit Markdown run uses the saved HTTP request and renders its result");
  const appWindow = BrowserWindow.getById(view.windowId);
  if (!appWindow) throw new Error("No app window");
  const nsApp = send.id(cls("NSApplication"), sel("sharedApplication"));
  const shown = () => !send.bool(nsApp, sel("isHidden")) && appWindow.isVisible();
  /** The shortcut brings a window behind other apps to the front, so hiding can take two. */
  const show = async () => {
    if (shown() && send.bool(nsApp, sel("isActive"))) return;
    app.toggleWindow();
    await waitUntil(() => shown() && send.bool(nsApp, sel("isActive")));
  };
  const hide = async () => {
    await show();
    app.toggleWindow();
    await waitUntil(() => !shown());
  };
  await checkMemory(cwd, output, open, evaluate, waitUntil, hide, show);
  checks.push(
    "Long output and responses show on demand, and hiding the window keeps content, focus and code help",
  );
  await open("scratch.ts");
  assert.equal(await evaluate("return editor.path();"), scratch);
  checks.push("panqe -o ./package.json opens and saves outside the workspace without moving it");
  // style-mod keeps mounted styles for the life of the page. Revisiting
  // a theme should reuse its rules, even after previewing several others.
  const themeSizes = await evaluate(`
    editor.focus();
    editor.key({ key: 't', code: 'KeyT', keyCode: 84, altKey: true, metaKey: true });
    await wait(() => document.activeElement?.matches('input[aria-label="find a theme"]'));
    const size = () => [...document.querySelectorAll('style')].reduce((n,s) => n+s.textContent.length, 0);
    const items = [...document.querySelectorAll('ul[aria-label="themes"] [role="option"]')];
    const start = items.findIndex(item => item.getAttribute('aria-selected') === 'true');
    if (start < 0) throw new Error('No selected theme');
    const keys = start >= 5 ? ['ArrowUp', 'ArrowDown'] : ['ArrowDown', 'ArrowUp'];
    const cycle = async () => {
      for (const key of keys) {
        for (let i=0; i<5; i++) {
          // WebKit throttles timers when the display is locked.
          const dom = view().dom;
          const previous = dom.className;
          await new Promise(resolve => {
            const observer = new MutationObserver(() => {
              if (dom.className === previous) return;
              observer.disconnect();
              resolve();
            });
            observer.observe(dom, {attributeFilter: ['class']});
            editor.key({key, code:key});
          });
        }
      }
      return size();
    };
    const first = await cycle();
    const second = await cycle();
    editor.key({key:'Escape',code:'Escape'});
    await wait(() => !document.querySelector('.palette'));
    return [first, second];
  `);
  assert.ok(Array.isArray(themeSizes) && themeSizes[0] > 0);
  assert.equal(themeSizes[1], themeSizes[0]);
  checks.push("revisiting themes reuses the mounted CodeMirror styles");
  // Simulate Electrobun returning from apply without handing off to the launcher.
  // Keep the real editor, close guard and runner active throughout the attempt.
  const local = await Updater.getLocalInfo();
  const ready = {
    version: "test",
    hash: "test",
    updateAvailable: true,
    updateReady: true,
    error: "",
  };
  Updater.getLocalInfo = async () => ({
    ...local,
    channel: "test",
    baseUrl: "https://example.invalid",
  });
  Updater.checkForUpdate = async () => ready;
  Updater.updateInfo = () => ready;
  Updater.applyUpdate = async () => {};
  await evaluate(`
    editor.key({ key: 'U', code: 'KeyU', keyCode: 85, shiftKey: true, metaKey: true });
    await wait(() => document.querySelector('.update-banner .notice-action'));
    document.querySelector('.update-banner .notice-action').click();
    await wait(() => document.querySelector('.notice')?.textContent.includes('update did not start') && !editor.readOnly());
    document.querySelector('.notice-dismiss').click();
    return true;
  `);
  checks.push("an aborted update unlocks the editor before running and closing");
  assert.equal(
    await evaluate(
      "editor.setValue('()'); editor.focus(); editor.select(1); editor.key({ key: 'Backspace', code: 'Backspace', keyCode: 8 }); return editor.getValue();",
    ),
    "",
  );
  checks.push("Backspace between brackets deletes both (closeBrackets keymap above the default)");
  const pid = await evaluate(
    `editor.setValue(${JSON.stringify(edited)}); editor.focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'r', code:'KeyR', keyCode:82, altKey:true, bubbles:true, cancelable:true })); await wait(() => /run active [0-9]+/.test(document.querySelector('.output pre')?.textContent ?? '')); return Number(document.querySelector('.output pre').textContent.match(/run active ([0-9]+)/)[1]);`,
  );
  assert.equal(typeof pid, "number");
  if (typeof pid === "number") runPid = pid;
  checks.push("Opt+R runs unsaved text through the actual UI and runner");
  // The check's toggle shortcut is registered at launch.
  await waitUntil(() => app.toggleShortcutStatus() !== "pending");
  assert.equal(app.toggleShortcutStatus(), "registered");
  if (shown() && send.bool(nsApp, sel("isActive"))) {
    app.toggleWindow();
    await waitUntil(() => !shown());
  }
  app.toggleWindow();
  await waitUntil(shown);
  app.toggleWindow();
  await waitUntil(() => !shown());
  app.toggleWindow();
  await waitUntil(shown);
  checks.push("toggleShortcut is registered; toggling hides panqe and shows it again");
  await evaluate(
    `editor.setValue(${JSON.stringify(edited)}); document.querySelector('.cog').click(); await wait(() => editor.path().endsWith('/settings.json')); editor.insertAtStart(' '); return true;`,
  );
  checks.push("dirty local document survives switching to dirty settings");
  // Exercise the registered window-close path before testing the quit path.
  const event = Electrobun.events.events.window.willClose({ id: view.windowId });
  Electrobun.events.emitEvent(event);
  assert.equal(event.response?.allow, false);
  await waitUntil(() => prompts.length === 1);
  await Bun.sleep(200);
  assert.equal(prompts[0]?.length, 2);
  assert.equal(await evaluate("return editor.readOnly();"), false);
  assert.equal(await readFile(scratch, "utf8"), initial);
  checks.push("Cancel vetoes native window-close and restores editing");

  await unlink(scratch);
  await mkdir(scratch);
  choice = "save";
  assert.equal(Utils.quit(), false);
  await waitUntil(() => prompts.length === 2);
  assert.equal(
    await evaluate(
      "await wait(() => document.querySelector('.notice')?.textContent.includes('kept open')); return editor.readOnly();",
    ),
    false,
  );
  checks.push("failed save keeps window open and dirty document recoverable");
  await rmdir(scratch);
  await writeFile(scratch, initial);
  assert.equal(
    await evaluate(
      `document.querySelector('.cog').click(); await wait(() => editor.path().endsWith('/scratch.ts')); return editor.getValue();`,
    ),
    edited,
  );
  checks.push("unsaved text survives failed shutdown and document switches");
  // Keep the dirty file hidden for the successful save-and-quit path.
  await evaluate(
    "document.querySelector('.cog').click(); await wait(() => editor.path().endsWith('/settings.json')); return true;",
  );
  choice = process.env["PANQE_CHECK_DISCARD"] === "1" ? "discard" : "save";
  checks.push(
    choice === "save"
      ? "Save writes hidden dirty document and terminates its running script before quit"
      : "Discard leaves disk unchanged and terminates the running script before quit",
  );
  successfulExit = true;
  Utils.quit();
} catch (error) {
  await Bun.write(
    join(output, "result.json"),
    JSON.stringify(
      { checks, error: String(error), stack: error instanceof Error ? error.stack : undefined },
      null,
      2,
    ),
  );
  server.stop(true);
  // This process only owns synthetic fixtures and has no user data to save.
  process.kill(process.pid, "SIGKILL");
}
