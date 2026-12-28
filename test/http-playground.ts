import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Exercise the real WebKit form, keybindings, saver and RPC against a loopback server. */
export async function checkHttpPlayground(
  root: string,
  open: (path: string) => Promise<string>,
  evaluate: (body: string) => Promise<unknown>,
  waitUntil: (predicate: () => boolean) => Promise<void>,
) {
  const calls: string[] = [];
  const queries: (string | null)[] = [];
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      calls.push(request.headers.get("authorization") ?? "");
      queries.push(new URL(request.url).searchParams.get("name"));
      return Response.json({ result: "local response" });
    },
  });
  const url = `http://127.0.0.1:${fixture.port}/items`;
  const path = join(root, "fixture.http");
  try {
    await Bun.write(path, "GET " + url);
    await open("./fixture.http");
    await evaluate(`
      const find = name => [...document.querySelectorAll(".http-playground button")].find(b => b.textContent === name);
      await wait(() => find("cURL"));
      find("source").click();
      await wait(() => document.querySelector('[aria-label="source"]'));
      const source = document.querySelector('[aria-label="source"]');
      const set = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      source.focus();
      set(source, "GE");
      await wait(() => document.querySelector(".http-send").disabled);
      if (document.activeElement !== source) throw new Error("Lost focus during an incomplete edit");
      set(source, "GET ${url}");
      await wait(() => !document.querySelector(".http-send").disabled);
      find("cURL").click();
      await wait(() => document.querySelector('[aria-label="cURL command"]'));
      const input = document.querySelector('[aria-label="cURL command"]');
      set(input, "curl -H 'Authorization: Bearer fixture-only' ${url}");
      await wait(() => !find("Replace from cURL").disabled);
      find("Replace from cURL").click();
      await wait(() => document.querySelector('[aria-label="Private credential"]')?.value === "fixture-only");
      editor.key({ key: "s", code: "KeyS", keyCode: 83, metaKey: true });
      return true;
    `);
    const saved = "# @auth bearer\nGET " + url;
    await waitUntil(() => readFileSync(path, "utf8") === saved);
    assert.deepEqual(calls, []);
    await evaluate(`
      editor.key({ key: "®", code: "KeyR", keyCode: 82, altKey: true });
      await wait(() => document.querySelector(".http-response pre")?.textContent.includes("local response"));
      document.querySelector(".http-send").click();
      await wait(() => document.querySelector('[aria-label="Response history"]')?.options.length === 2);
      const params = [...document.querySelectorAll(".http-tabs button")].find(b => b.textContent === "params");
      params.click();
      await wait(() => document.querySelector('[aria-label="params"]'));
      const input = document.querySelector('[aria-label="params"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "name={{previous.body.result}}");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(() => editor.getValue().includes("# @param"));
      editor.key({ key: "P", code: "KeyP", metaKey: true, shiftKey: true });
      const command = () => document.querySelector('.palette-name[title="http: send request"]');
      await wait(command);
      command().click();
      await wait(() => document.querySelector('[aria-label="Response history"]')?.options.length === 3);
      editor.key({ key: "s", code: "KeyS", keyCode: 83, metaKey: true });
      return true;
    `);
    assert.deepEqual(calls, Array(3).fill("Bearer fixture-only"));
    assert.deepEqual(queries, [null, null, "local response"]);
    await waitUntil(
      () =>
        readFileSync(path, "utf8") ===
        saved.replace("GET ", "# @param name={{previous.body.result}}\nGET "),
    );
  } finally {
    fixture.stop(true);
  }
}
