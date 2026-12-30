import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHOWN_CHARS } from "../src/mainview/shown-text";

const languageServers = () =>
  Bun.spawnSync(["pgrep", "-P", String(process.pid), "-f", "--", "--lsp"])
    .stdout.toString()
    .split("\n")
    .filter(Boolean);

/** What panqe leaves out or gives back to save memory must not be missed. */
export async function checkMemory(
  root: string,
  workspace: string,
  open: (path: string) => Promise<string>,
  evaluate: (body: string) => Promise<unknown>,
  waitUntil: (predicate: () => boolean) => Promise<void>,
  hide: () => Promise<void>,
  show: () => Promise<void>,
) {
  await Bun.write(
    join(workspace, "long.ts"),
    'for (let i = 0; i < 12000; i++) console.log("line " + i + " " + "x".repeat(50));\nconsole.log("the end");\n',
  );
  await open("long.ts");
  await evaluate(`
    editor.focus();
    editor.key({ key: "r", code: "KeyR", keyCode: 82, altKey: true });
    const text = () => document.querySelector(".output pre")?.textContent ?? "";
    const button = name => [...document.querySelectorAll(".output-button")].find(b=>b.textContent===name);
    await wait(()=>text().endsWith("the end\\n") && button("show all"));
    if(text().length>${2 * SHOWN_CHARS} || !/^line \\d+ x+\\n/.test(text()))
      throw new Error("Long output not cut at a line: "+text().length+" "+text().slice(0,80));
    let copied;
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async t=>{copied=t}}});
    try {
      button("copy").click();
      await wait(()=>copied!==undefined);
    } finally { delete navigator.clipboard; }
    if(!copied.startsWith("line 0 ")||!copied.endsWith("the end\\n"))throw new Error("Copied only a part");
    button("show all").click();
    await wait(()=>text()===copied && !button("show all"));
    document.querySelector('[aria-label="close output"]').click();
    return true;
  `);

  const long = "0123456789\n".repeat(50_000);
  const fixture = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(long) });
  try {
    await Bun.write(join(root, "long.http"), "GET http://127.0.0.1:" + fixture.port);
    await open("./long.http");
    await evaluate(`
      await wait(()=>document.querySelector(".http-send"));
      document.querySelector(".http-send").click();
      const shown = () => document.querySelector(".http-response pre")?.textContent;
      await wait(()=>shown()?.startsWith("0123"));
      if(shown().length>${SHOWN_CHARS}+1||!shown().endsWith("9\\n"))throw new Error("Long response not cut: "+shown().length);
      document.querySelector(".http-more").click();
      await wait(()=>shown().length===${long.length} && !document.querySelector(".http-more"));
      return true;
    `);
  } finally {
    fixture.stop(true);
  }

  // Hiding makes the editor invisible for a moment. Everything must be as it was after.
  const scroll = "Array.from({length:3000},(_,i)=>'// line '+i).join('\\n')";
  await Bun.write(join(root, "hidden.ts"), "const point = { longitude: 1 };\n");
  await open("./hidden.ts");
  await waitUntil(() => languageServers().length === 1);
  const before = await evaluate(`
    editor.setValue(editor.getValue()+${scroll}+"\\npoint.");
    editor.focus();
    const at=view().state.doc.line(1500).from;
    editor.select(at);
    view().scrollDOM.scrollTop=20000;
    await delay(200);
    return [view().scrollDOM.scrollTop, view().hasFocus];
  `);
  const pid = languageServers()[0];
  const state = `
    await delay(100);
    if(getComputedStyle(view().dom).visibility!=="visible")throw new Error("Editor stayed invisible");
    return [view().scrollDOM.scrollTop, view().hasFocus];
  `;
  assert.deepEqual((before as unknown[])[1], true);
  // Shown again before and after the moment is over, and before the server stops.
  for (const ms of [100, 700]) {
    await hide();
    await Bun.sleep(ms);
    await show();
    assert.deepEqual(await evaluate(state), before);
  }
  assert.deepEqual(languageServers(), [pid]);
  await hide();
  await waitUntil(() => languageServers().length === 0);
  await show();
  assert.deepEqual(await evaluate(state), before);
  await waitUntil(() => languageServers().length === 1);
  const complete = `
    editor.focus();
    editor.select(view().state.doc.length);
    editor.key({key:" ",code:"Space",keyCode:32,ctrlKey:true});
    await wait(()=>[...document.querySelectorAll(".cm-tooltip-autocomplete li")].some(li=>li.textContent.includes("longitude")));
    editor.key({key:"Escape",code:"Escape",keyCode:27});
    return true;
  `;
  await evaluate(complete);

  await evaluate(`
    editor.key({key:"P",code:"KeyP",keyCode:80,metaKey:true,shiftKey:true});
    await wait(()=>document.activeElement?.matches("input.palette-input"));
    return true;
  `);
  await hide();
  await Bun.sleep(700);
  await show();
  await evaluate(`
    await delay(100);
    if(!document.activeElement?.matches("input.palette-input"))throw new Error("Palette lost focus");
    editor.key({key:"Escape",code:"Escape",keyCode:27});
    await wait(()=>!document.querySelector(".palette"));
    editor.setValue("");
    editor.key({key:"s",code:"KeyS",keyCode:83,metaKey:true});
    return true;
  `);

  // The server reads the setting when it starts.
  const settings = join(root, "settings.json");
  const saved = readFileSync(settings, "utf8");
  const previous = languageServers()[0];
  assert.ok(previous);
  await open("./settings.json");
  await evaluate(`
    editor.setValue(JSON.stringify({...JSON.parse(editor.getValue()),editor:{autoImports:true}}));
    editor.focus();
    editor.key({key:"s",code:"KeyS",keyCode:83,metaKey:true});
    return true;
  `);
  await waitUntil(() => readFileSync(settings, "utf8") !== saved);
  await waitUntil(() => !languageServers().includes(previous));
  await open("./hidden.ts");
  await waitUntil(() => languageServers().length === 1);
  await evaluate(
    `editor.setValue("const point = { longitude: 1 };\\npoint.");` +
      complete.replace(
        "return true;",
        `editor.setValue("");editor.key({key:"s",code:"KeyS",keyCode:83,metaKey:true});return true;`,
      ),
  );
  await open("./settings.json");
  await evaluate(`
    editor.setValue(${JSON.stringify(saved)});
    editor.focus();
    editor.key({key:"s",code:"KeyS",keyCode:83,metaKey:true});
    return true;
  `);
  await waitUntil(() => readFileSync(settings, "utf8") === saved);

  await Bun.write(join(root, "hidden.csv"), "letter\nz\na");
  await open("./hidden.csv");
  await evaluate(`
    editor.focus();
    editor.key({key:"P",code:"KeyP",keyCode:80,metaKey:true,shiftKey:true});
    const item=()=>document.querySelector('.palette-name[title="view: data table"]');
    await wait(item);
    item().click();
    const cell=()=>document.querySelector(".data-grid tbody button:not([disabled])");
    await wait(cell);
    cell().click();
    await wait(()=>document.querySelector(".data-grid textarea"));
    const area=document.querySelector(".data-grid textarea");
    area.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(area,"half typed");
    area.dispatchEvent(new Event("input",{bubbles:true}));
    return true;
  `);
  await hide();
  await Bun.sleep(700);
  await show();
  await evaluate(`
    await delay(100);
    const area=document.querySelector(".data-grid textarea");
    if(area?.value!=="half typed"||document.activeElement!==area)throw new Error("Lost the open cell: "+area?.value+" "+document.activeElement?.outerHTML.slice(0,80));
    editor.key({key:"Escape",code:"Escape",keyCode:27});
    await wait(()=>!document.querySelector(".data-grid textarea"));
    editor.key({key:"w",code:"KeyW",keyCode:87,metaKey:true});
    await wait(()=>!document.querySelector(".data-grid"));
    return true;
  `);
}
