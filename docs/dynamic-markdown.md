# Dynamic Markdown

Name a JS/TS code block, run it, and show its result anywhere in the Markdown preview.

````md
```ts #users cache=5m
const { body } = await panqe.http("users.http");
export default { total: body.length, items: body };
```

There are {{users.total}} users.

{{users.items | table}}
````

## Blocks

A block is dynamic when `#name` follows its language: `ts`, `typescript`, `mts`, `tsx`, `js`, `javascript`, `mjs` or `jsx`. Names start with a letter or `_`, then take letters, digits, `_` and `-`. They must be unique in the document. Fences without a name work as before.

The result is the block's `export default`. Panqe calls an exported function and awaits its result. It also awaits promises in the export, including array items and object properties. Results are plain data:

- Dates become ISO strings, Maps objects, Sets and typed arrays arrays, and bigints strings.
- A `Blob` becomes a `data:` URL. Give it a type (`new Blob([bytes], { type: "image/png" })`) to show it with `image`.
- Circular references and results over 2 MB as JSON are errors.

The block's process ends once its default export settles, even with timers or servers still open. If a child process keeps stdout or stderr open, Panqe briefly drains the output and stops the remaining processes in the block's group. A child in a separate process group can continue running, but its output is disconnected.

| Modifier    | Effect                                                                           |
| ----------- | -------------------------------------------------------------------------------- |
| `hidden`    | The preview leaves the block out. Edit it in the split view's source.            |
| `collapsed` | The preview shows one line with the block's status and a run button.             |
| `cache=5m`  | Run All keeps a result younger than this if the code is unchanged. `s`, `m`, `h` |

A hidden or collapsed block opens while the cursor is inside it.

## Running

Blocks run only when you ask. Opening or saving a document never runs a named block, whatever `runOnSave` says.

- **Opt+R** runs the block at the cursor (or the document's only block).
- **▶ run** on a block runs that block.
- **▶ run all** in the preview header, or **Opt+Shift+R**, runs every JS/TS block in order, unnamed ones included.

Running one block always ignores its cache. Each block is its own Bun process next to the document, so relative imports and `node_modules` resolve as in a file there. Blocks don't share variables. Logs and errors appear in the output panel.

Run All checks for duplicate names before skipping cached blocks. Results stay in the window's memory across file switches, including runs that finish in the background. Panqe keeps up to 64 completed block names per file across 12 recent files, and drops the results of the oldest files once all results exceed about 24 MB as JSON. It protects running blocks from eviction. Renaming a file in Panqe moves its results to the new path. Deleting the file or closing the window clears its results. After an edit to a block its result is dimmed until it runs again.

## Showing results

`{{name}}`, `{{name.path}}`, `{{name.items[0]}}` and `{{name["a key"]}}` read from a result. Add a renderer after `|`:

| Renderer   | Shows                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| `plain`    | Text; the default. Objects as compact JSON.                                                                      |
| `json`     | Indented JSON.                                                                                                   |
| `table`    | An array of objects, arrays or values, or an object's entries. Up to 500 rows and 50 columns.                    |
| `markdown` | A string as formatted Markdown.                                                                                  |
| `chart`    | One series as bars, or `chart line`. Numbers, `{ label: number }`, or `{ label, value }` rows. Up to 200 values. |
| `image`    | An `http(s)` or `data:image/` URL, or `{ src, alt }`.                                                            |
| `code`     | A code block. `code ts` labels its language; the text isn't highlighted.                                         |

Chart rows without `label` and `value` use their first text field and first number field.

Inside a Markdown table, escape the pipe: `{{users.total \| plain}}`.

A token whose name isn't a block in the document stays an ordinary template placeholder, as does one whose block hasn't run. Tokens in code aren't replaced. The line with the cursor shows its source.

Results are rendered as text and a fixed set of elements. HTML in a value, or in `markdown`, is shown as text, and only `http(s)` links open.

## The `panqe` global

Available in every script panqe runs: named and unnamed blocks, `.ts`/`.js` files and `bun:test` files.

```ts
await panqe.http("api/users.http"); // { status, headers, body, … }
await panqe.files.read("notes/a.md"); // text
await panqe.files.list("notes"); // [{ name, dir }], the root without a path
await panqe.tasks.list(); // task lists with their tasks, done states and sub-tasks
await panqe.tasks.read("sprint", "ship it"); // the task's Markdown
```

`panqe.http` runs a request saved in a `.http` or `.rest` file. All calls are read-only, except for what the request itself does.

Paths are relative to the workspace root and can't leave it or name dot-files. The workspace follows the document: a local document uses `local.workingDirectory`, an R2 or Google Drive document uses that provider's workspace.

## Limits

- Calls see saved files. Save (Cmd+S) before relying on an edit.
- Code in blocks is not sandboxed. It is a Bun process with your user's access, like any other code panqe runs. Read a document's blocks before running them.
- Cloud documents run from a temporary folder, so relative imports and local files don't resolve. Use `panqe.files`. Google Drive needs a signed-in account.
- `panqe.files.read` returns text; binary files aren't supported. In a cloud workspace a failed download is reported like a missing file.
- `panqe.http` passes on only the file's text. Paths inside a request (such as a body read from a file) have no base folder. Response bodies arrive as JSON data, so binary ones may not survive.
- Stopping a run ends the script, but not a request `panqe.http` already sent.
- `panqe` isn't defined in workers or in Bun processes the script starts.
- `image` doesn't load workspace files.
- The type checker (Cmd+Shift+K) knows `panqe`. Editor completions know it in Markdown blocks, not in standalone files.
- Blocks inside lists or quotes don't run with Opt+R or Run All, and can't be dynamic.
