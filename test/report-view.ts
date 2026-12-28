import { strict as assert } from "node:assert";
import { join } from "node:path";

/** Exercise the packaged script bridge and saved request together without a real service. */
export async function checkReport(
  workspace: string,
  open: (path: string) => Promise<string>,
  evaluate: (body: string) => Promise<unknown>,
) {
  const calls: unknown[] = [];
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      calls.push([request.method, new URL(request.url).pathname, await request.json()]);
      return Response.json({ name: "Rendered user 142", id: 142 }, { status: 201 });
    },
  });
  const doc = [
    "# Users",
    "",
    "~~~ts #users cache=5m",
    'const { body } = await panqe.http("create-user.http");',
    "export default body;",
    "~~~",
    "",
    "Created {{users.name}}",
  ].join("\n");
  try {
    await Bun.write(
      join(workspace, "create-user.http"),
      [
        "# @env local",
        "# @var baseUrl=http://127.0.0.1:" + fixture.port,
        "# @use local",
        "POST {{baseUrl}}/api/users",
        "Content-Type: application/json",
        "",
        '{"name":"Jane"}',
      ].join("\n"),
    );
    await Bun.write(join(workspace, "report.md"), doc);
    await open("report.md");
    await evaluate(`
      editor.focus();
      editor.select(0);
      editor.key({key:"V",code:"KeyV",keyCode:86,metaKey:true,shiftKey:true});
      await wait(()=>document.querySelector(".preview-full"));
      await delay(80);
      return true;
    `);
    assert.deepEqual(calls, []);
    const original = await evaluate(`
      editor.key({ key: "R", code: "KeyR", keyCode: 82, altKey:true, shiftKey:true });
      await wait(()=>document.querySelector(".preview-body")?.textContent.includes("Rendered user 142"));
      document.querySelector('.preview-header [aria-label="close preview"]').click();
      await wait(()=>!document.querySelector('.preview'));
      document.querySelector('[aria-label="close output"]')?.click();
      return editor.getValue();
    `);
    assert.equal(original, doc);
    // Checking a request then returning to its report must not replay a POST.
    await open("create-user.http");
    await evaluate('await wait(()=>document.querySelector(".http-playground"));return true;');
    await open("report.md");
    await evaluate(`
      editor.focus();
      editor.select(0);
      editor.key({key:"V",code:"KeyV",keyCode:86,metaKey:true,shiftKey:true});
      await wait(()=>document.querySelector(".preview-body")?.textContent.includes("Rendered user 142"));
      document.querySelector('.preview-header [title^="run all code blocks"]').click();
      await wait(()=>document.querySelector('.toast')?.textContent.includes('cached'));
      document.querySelector('.preview-header [aria-label="close preview"]').click();
      await wait(()=>!document.querySelector('.preview'));
      return true;
    `);
    assert.deepEqual(calls, [["POST", "/api/users", { name: "Jane" }]]);
  } finally {
    fixture.stop(true);
  }
}
