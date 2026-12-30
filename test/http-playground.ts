import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Exercise the real WebKit form, keybindings, saver and RPC against a loopback server. */
export async function checkHttpPlayground(
  root: string,
  workspace: string,
  open: (path: string) => Promise<string>,
  command: (...args: string[]) => Promise<string>,
  evaluate: (body: string) => Promise<unknown>,
  waitUntil: (predicate: () => boolean) => Promise<void>,
) {
  const calls: string[] = [];
  const queries: (string | null)[] = [];
  const slow = Promise.withResolvers<Response>();
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      calls.push(request.headers.get("authorization") ?? "");
      queries.push(new URL(request.url).searchParams.get("name"));
      const url = new URL(request.url);
      if (url.pathname === "/slow") return slow.promise;
      return Response.json({
        result: "local response",
        request: request.method + " " + url.pathname + url.search,
      });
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
      if (document.querySelector('[aria-label^="Insert variable"]'))
        throw new Error("Offered to insert without any variables");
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
    const collectionPath = join(root, "collection.http");
    await Bun.write(collectionPath, "");
    await open("./collection.http");
    await evaluate(`
      const get = label => document.querySelector('[aria-label="'+label+'"]');
      const set = async (label, value) => {
        await wait(()=>get(label));
        const el=get(label);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
        el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));
        await delay(20);
      };
      const requests = () => document.querySelectorAll(".http-list .http-select");
      const expectBody = text => wait(()=>document.querySelector(".http-response pre")?.textContent.includes(text));
      const send = async text => {
        document.querySelector(".http-send").click();
        await expectBody(text);
      };
      const add = async count => {
        [...document.querySelectorAll(".http-switcher button")].find(b=>b.textContent==="+ Request").click();
        await wait(()=>requests().length===count && get("URL").value==="");
        if(document.querySelector(".http-response"))throw new Error("New request inherited the previous response");
      };
      await wait(()=>get("URL")?.value==="");
      await set("Base URL","http://127.0.0.1:${fixture.port}/someapi");
      document.querySelector(".http-shared button").click();
      await set("Variable value 1","foobar");
      if(editor.getValue().includes("# @var"))throw new Error("Persisted unnamed variable");
      await set("Variable name 1","user");
      editor.setValue(editor.getValue().replace("user=foobar","user=synced"));
      await wait(()=>get("Variable value 1").value==="synced");
      await set("Variable value 1","foobar");
      document.querySelector(".http-shared button").click();
      await set("URL","/user?name=");
      get("URL").setSelectionRange(0,0);
      await set("Insert variable in url","user");
      await wait(()=>get("URL").value==="/user?name={{user}}");
      await send("GET /someapi/user?name=foobar");
      await add(2);
      await set("Method","POST");
      await set("URL","/register");
      document.querySelector(".http-shared button").click();
      await wait(()=>get("Variable name 1") && get("body"));
      await set("Content type","json");
      document.querySelector(".http-shared button").click();
      await set("body",'{"name":"foobar"}');
      await send("POST /someapi/register");
      await add(3);
      await set("Method","PUT");
      await set("URL","/items");
      await set("body","item update");
      await send("PUT /someapi/items");
      get("Response headers").click();
      await wait(()=>get("Response headers").getAttribute("aria-pressed")==="true");
      document.querySelector(".http-send").click();
      await wait(()=>get("Response history")?.options.length===2);
      if(get("Response headers").getAttribute("aria-pressed")!=="true")throw new Error("Lost response tab");
      requests()[1].click();
      await expectBody("POST /someapi/register");
      if(get("body").value!=='{"name":"foobar"}' || get("Content type").value!=="json")throw new Error("Lost JSON draft");
      requests()[0].click();
      await expectBody("GET /someapi/user?name=foobar");
      if(get("Method").value!=="GET" || get("body"))throw new Error("GET inherited body");
      requests()[2].click();
      await expectBody("PUT /someapi/items");
      if(get("body").value!=="item update")throw new Error("Lost PUT draft");
      editor.key({key:"s",code:"KeyS",metaKey:true});
      return true;
    `);
    await waitUntil(() => readFileSync(collectionPath, "utf8").includes("item update"));
    const savedCollection = readFileSync(collectionPath, "utf8");
    assert.equal(savedCollection.split("# @base ").length, 2);
    assert.ok(savedCollection.includes("GET /user?name={{user}}"));
    assert.ok(
      savedCollection.includes(
        'POST /register\nContent-Type: application/json\n\n{"name":"foobar"}',
      ),
    );
    assert.ok(savedCollection.includes("PUT /items\n\nitem update"));
    assert.ok(!savedCollection.includes("local response"));
    assert.deepEqual(calls.slice(3), ["", "", "", ""]);
    assert.deepEqual(queries.slice(3), ["foobar", null, null, null]);
    await evaluate(`
      document.querySelectorAll(".http-list .http-select")[1].click();
      await wait(()=>document.querySelector('[aria-label="Method"]').value==="POST");
      document.querySelector('[aria-label="Remove request"]').click();
      const count=()=>document.querySelectorAll(".http-list .http-select").length;
      await wait(()=>count()===2);
      document.activeElement.blur();
      editor.key({key:"z",code:"KeyZ",keyCode:90,metaKey:true});
      await wait(()=>count()===3 && editor.getValue().includes("POST /register"));
      document.querySelectorAll(".http-list .http-select")[1].click();
      await wait(()=>document.querySelector('[aria-label="Method"]').value==="POST");
      document.querySelector('[aria-label="Remove request"]').click();
      await wait(()=>count()===2);
      await wait(()=>document.querySelector(".http-response pre")?.textContent.includes("PUT /someapi/items"));
      editor.key({key:"s",code:"KeyS",metaKey:true});
      return true;
    `);
    await waitUntil(() => !readFileSync(collectionPath, "utf8").includes("POST /register"));
    const openPath = join(workspace, "open.http");
    await Bun.write(openPath, "GET /opened");
    await open(openPath);
    await evaluate(`
      const files = () => document.querySelector('.explorer-file-list[aria-label="workspace files"]');
      const requests = name => [...files().querySelectorAll("button")]
        .find(b=>b.title===name)?.querySelector(".explorer-requests")?.textContent;
      await wait(()=>document.querySelector('[aria-label="URL"]')?.value==="/opened");
      editor.key({key:"P",code:"KeyP",metaKey:true,shiftKey:true});
      const command = () => document.querySelector('.palette-name[title="view: toggle files explorer"]');
      await wait(command);
      command().click();
      await wait(files);
      await wait(()=>requests("listed.http")==="GET /stored POST /unopened ");
      await wait(()=>requests("open.http")==="GET /opened ");
      const file = [...files().querySelectorAll("button")].find(b=>b.title==="listed.http");
      if(file.scrollWidth>file.clientWidth)throw new Error("Requests overflow the sidebar");
      editor.setValue("GET /edited");
      await wait(()=>requests("open.http")==="GET /edited ");
      editor.setValue("GE");
      await delay(50);
      if(requests("open.http")!=="GET /edited ")throw new Error("Lost the list during an incomplete edit");
      editor.setValue("GET /opened");
      editor.key({key:"s",code:"KeyS",metaKey:true});
      return true;
    `);
    await waitUntil(() => readFileSync(openPath, "utf8") === "GET /opened");
    // External edits arrive after a panqe command changes the workspace.
    await Bun.write(join(workspace, "listed.http"), "GE");
    await command("mkdir", "http-refresh");
    await command("rm", "-r", "http-refresh");
    await evaluate(`
      const files = () => document.querySelector('.explorer-file-list[aria-label="workspace files"]');
      const requests = name => [...files().querySelectorAll("button")]
        .find(b=>b.title===name)?.querySelector(".explorer-requests")?.textContent;
      await wait(()=>requests("listed.http")===undefined);
      if(requests("open.http")!=="GET /opened ")throw new Error("Lost the open file's requests");
      editor.key({key:"P",code:"KeyP",metaKey:true,shiftKey:true});
      const toggle = () => document.querySelector('.palette-name[title="view: toggle files explorer"]');
      await wait(toggle);
      toggle().click();
      await wait(()=>!files());
      return true;
    `);
    const asyncPath = join(root, "parallel.http");
    await Bun.write(
      asyncPath,
      `# @base http://127.0.0.1:${fixture.port}\n### slow\nGET /slow\n### fast\nGET /fast`,
    );
    await open("./parallel.http");
    await evaluate(`
      const send = () => document.querySelector(".http-send");
      await wait(()=>document.querySelector('[aria-label="URL"]')?.value==="/slow");
      send().click();
      await wait(()=>send().disabled);
      document.querySelectorAll(".http-list .http-select")[1].click();
      await wait(()=>!send().disabled);
      send().click();
      await wait(()=>document.querySelector(".http-response pre")?.textContent.includes("GET /fast"));
      return true;
    `);
    slow.resolve(new Response("x".repeat(1024 * 1024 + 1)));
    await evaluate(`
      const buttons = document.querySelectorAll(".http-list .http-select");
      await wait(()=>buttons[0].querySelector(".http-error"));
      if(document.querySelector(".http-playground [role=alert]"))throw new Error("Error leaked into the fast request");
      buttons[0].click();
      await wait(()=>document.querySelector(".http-playground [role=alert]")?.textContent.includes("1 MiB"));
      const set = (el, value) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input", {bubbles:true}));
      };
      // A typed reference offers other requests' responses. This request has none of its own.
      set(document.querySelector('[aria-label="URL"]'), "/{{previous.status}}");
      const chain = () => document.querySelector('[aria-label="Chain from"]');
      await wait(chain);
      if(document.querySelector(".http-origin"))throw new Error("Resolved without a response");
      const fast = [...chain().options].find(o=>o.textContent.includes("GET /fast"));
      set(chain(), fast.value);
      await wait(()=>document.querySelector(".http-origin")?.textContent.endsWith("/200"));
      editor.key({key:"s",code:"KeyS",metaKey:true});
      return true;
    `);
    await waitUntil(() => readFileSync(asyncPath, "utf8").includes("/{{previous.status}}"));
  } finally {
    fixture.stop(true);
  }
}
