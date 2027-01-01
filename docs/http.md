# HTTP playground

Choose **http: new** in the command palette (Cmd+Shift+P) to name a request file, or **http: open scratch.http** to jump to the scratch file. Each file can hold several requests. Edits use Panqe's normal editor, autosave, Cmd+S and workspace sync. Use **source** to edit the file as text.

**Send**, **http: send request** and **Opt+R** send only the selected request, including unsaved changes. Opt+R follows the `run.code` binding in keybindings.json. Opening, editing, saving, importing cURL and browsing history never send a request.

## Try a collection

1. Set **Base URL** to `http://localhost:3000/someapi` once for the file.
2. Select **GET**, enter `/user?name=foobar` in the path field and choose **Send**. The line under the path shows the full URL.
3. Choose **+ Request**, select **POST** and enter `/register`. The body editor opens. Choose **JSON** and type `{"name":"foobar"}`. This sets the Content-Type header.
4. Add a **PUT** request for `/items` with its own body. Click a method and path in the request list to return to its draft and last response. To remove the selected request, choose **×**. Cmd+Z outside a text field brings it back, without its private credential, response history or **Chain from** choice.

A full URL overrides the base. Paths with or without a leading slash append to the base path. Keep query strings in the request. Click an open tab again to give the response more room.

**Variables** lets you reuse values across the file. Enter `user` under Name and `foobar` under Value. In the path field, type `/user?name=`, then choose **Insert variable → user**. The field now reads `/user?name={{user}}` and the URL preview ends in `/user?name=foobar`. Insert also works at the cursor in the body, headers, params and assertions. For more than one set of values, add an environment under **Variables → Environments**.

The files tab in the sidebar lists the requests in each `.http` file under its name. New requests appear once they have a URL.

## Source format

Single requests still work as before. In a collection, put shared settings above the first `###` line. Each request starts with `###` and a unique identifier. Titles can include spaces. To include a literal line beginning with `###` inside a body, prefix it with a backslash. The form does this automatically.

```http
# @base http://localhost:3000/someapi
### user
GET /user?name=foobar
### register
POST /register
Content-Type: application/json

{"name":"foobar"}
### items
PUT /items
Content-Type: application/json

{"id":42,"quantity":3}
```

## Environments and checks

With a local API listening on port 3000, paste this into **source** and adjust the path and expected status to match your API.

```http
# @use local
# @env local
# @var base=http://127.0.0.1:3000
# @var name=Ada
# @env test
# @var base=http://127.0.0.1:4000
# @var name=Sam
# @param verbose=true
# @assert status = 201
# @assert headers.content-type contains json
# @assert body.name = {{name}}
POST {{base}}/users
Content-Type: application/json

{"name":"{{name}}"}
```

- **variables** adds or removes named environments. Select an environment next to the base URL and enter one name and value per row. The selected name and all environments are saved. The default environment is `default`.
- **params** appends URL-encoded `name=value` pairs, one per line. Repeated keys are allowed. A query already in the URL stays there.
- **headers** accepts one `Name: value` per line. Bun manages Host, Content-Length and Transfer-Encoding.
- An optional version such as `HTTP/1.1` after the URL is ignored.
- **body** is text. Set Content-Type in headers for JSON or other formats. GET and HEAD ignore whitespace-only bodies and reject other bodies.
- **assertions** takes one rule per line. Compare `status`, `headers.<name>`, `body` or a path like `body.items.0.id` with `=` or `contains`. Comparisons use text. A missing path fails. See **checks** for each result.

Panqe replaces `{{name}}` once in the URL, parameter names and values, header values, body and expected values. In the URL and body, substitution is literal. Supply any required escaping yourself. Missing values and malformed rules stop the request before it is sent.

## Authentication and cURL

Use **auth** for a bearer token, Basic `username:password` or an X-API-Key value. Resolve the URL first. Panqe saves the mode as `# @auth bearer`, `# @auth basic` or `# @auth api-key`. The masked credential lives in memory for the open file, request, environment and destination origin. Clear it by emptying the field or switching files. Check the destination before sending.

**All other request fields are plain text and can sync**, including variables, URLs, custom headers and bodies. Avoid putting secrets there. A server may also echo sensitive data in its response.

Paste a single command into **cURL**, review the URL, headers and body for secrets, then choose **Replace from cURL**. This replaces only the selected request. Shared settings and other requests stay intact. Panqe parses literal quoted arguments and line continuations without running a shell. It accepts common options including `-X`, `-I`/`--head`, `-H`, `-u`, `--url`, `-d`, `--data-raw`, `--data-binary` and `--json`. File uploads, shell expansion and arbitrary flags are unsupported. Single-quote literal dollar signs and backticks or escape them with a backslash. Recognized bearer, Basic and X-API-Key values go to the private field. Cookie headers are rejected.

**Copy as cURL** resolves saved variables, substitutes placeholders for private auth and masks common sensitive headers. Requests that require previous response data must have those references removed or replaced before export.

HEAD exports use `--head`. For bodies without a Content-Type, `-H 'Content-Type:'` suppresses cURL's default form encoding header. Importing the command preserves that omission.

## Responses and chaining

The response shows status, elapsed milliseconds, byte count, formatted JSON or UTF-8 text, headers and checks. Redirects appear as responses. Panqe sends no automatic follow-up. Requests time out after eight seconds and responses over 1 MiB are rejected. Of a body or headers longer than 200,000 characters, the start is shown. Choose **Show all** for the rest.

JSON integer literals outside JavaScript's safe integer range arrive as strings with all digits intact in the preview, assertions, chained requests and scripts. Each Set-Cookie header appears on a separate line. Scripts receive the values joined by newlines in `headers["set-cookie"]`.

The window keeps the latest 12 responses in memory and preserves the last result for each of the 12 most recently used requests, up to 8 MiB in total. The newest response always stays. **Response history** shows entries for the selected request and environment. **Clear history** removes those entries. Closing the window's session discards the history. Responses never become part of the synced file.

Type a reference such as `{{previous.body.id}}` to use data from an earlier response. **Chain from** then appears. Use it to choose a response in the same workspace and environment. The default is the latest response for the selected request, so a new request needs a choice here. For example, after creating a user, enter `{{base}}/users/{{previous.body.id}}` in a GET request and choose the POST response. You can also use `{{previous.headers.etag}}` or `{{previous.status}}`. Only the reference text is saved. Selecting a history entry for viewing leaves the chain selection unchanged.

## Scripting in Panqe

Use a saved request from a trusted script or named Markdown block. The path is relative to the workspace root. The script runs the first request with the saved environment and base URL. Switching requests in the playground does not affect scripts. Private Auth credentials and previous responses belong to the playground, so choose a request that does not require either.

```ts
const { status, body } = await panqe.http("users.http");
console.log(status, body);
```

## Bun scripting

`src/bun/http.ts` exports `executeHttp(source: string)`. Pass the saved file text. It uses Bun's fetch and needs no running app.

```ts
import { executeHttp } from "./src/bun/http";

const response = await executeHttp(await Bun.file("users.http").text());
console.log(response.status, response.headers["content-type"], response.body);
```

The promise resolves with `body` (parsed JSON or text), `status`, `statusText`, lowercase `headers`, `elapsedMs`, `bytes` and `assertions` (each with `rule` and `passed`). HTTP errors and failed checks return results. Invalid input, unavailable private credentials or previous responses, transport failures and size limits reject the promise. The standalone call has no access to the playground's in-memory state.
