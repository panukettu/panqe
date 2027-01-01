# panqe

a quick editor with gdrive/r2 sync

## Install (macOS Apple Silicon)

```sh
curl -fsSL https://2p.gs/panqe.sh | bash
```

_(Downloads the latest `macos-arm64-panqe.dmg` from GitHub Releases into `/Applications/panqe.app`. Override with `PANQE_VERSION=v0.3.5` or `PANQE_INSTALL_DIR=~/Applications`.)_

## Requirements (building from source)

- macOS 14+
- [Hutch](https://framework.blackboard.sh/electrobun/guides/quick-start/) on `PATH` (`~/.hutch/bin`). Hutch pins Electrobun and the Bun toolchain per project (see `hutch.config.ts`).

## Commands

| Command               | What it does                           |
| --------------------- | -------------------------------------- |
| `hutch run install`   | Install dependencies from `hutch.lock` |
| `hutch run dev`       | Build, launch, rebuild on change       |
| `hutch run start`     | Build and launch once                  |
| `hutch run release`   | Stable release build (`.app` + `.dmg`) |
| `hutch run lint`      | oxlint                                 |
| `hutch run fmt`       | oxfmt (write)                          |
| `hutch run fmt:check` | oxfmt (check only)                     |

Scripts also run without `run` (`hutch dev`, `hutch release`) unless the name is a hutch built-in. Plain `hutch build` is hutch's `bun build` pass-through, not the app build.

On macOS, the build gives Panqe's launcher a distinct UUID so Local Network permissions stay separate from other Electrobun apps. Use `hutch run release` to sign the finished app ad hoc. To use a signing identity, set `ELECTROBUN_DEVELOPER_ID` before running the command.

## Layout

```
src/
├── bun/
│   ├── index.ts         # main process: window, app menu (Cmd+, = settings), RPC handlers
│   ├── cli-server.ts    # unix socket for the `panqe` command + the ~/.local/bin/panqe shim
│   ├── lsp.ts           # spawns TypeScript's native `tsc --lsp`, frames its JSON-RPC
│   ├── cloud.ts         # cloud scratch files: open/save/poll, checksum conflict checks before upload
│   ├── google-auth.ts   # Google sign-in (browser + loopback, PKCE), refresh token in the Keychain
│   ├── google-drive.ts  # Drive v3 REST: folder path → file, md5, download, upload
│   ├── providers.ts     # runtime cloud credentials loader (~/.config/panqe/providers.json)
│   ├── r2.ts            # Cloudflare R2 S3-compatible REST (SigV4): open, list, md5, download, upload
│   ├── checker.ts       # `bun check` type-checking for JS/TS files and Markdown code fences
│   ├── format.ts        # `bun fmt` document formatting for TS/JS/Markdown/JSON/CSS/HTML/YAML
│   ├── runner.ts        # run.code: runs the open .ts/.mts/.js/.mjs/.tsx/.jsx with the app's Bun
│   ├── frame-rate.ts    # lifts WebKit's near-60fps cap on the WKWebView (fullFrameRate setting)
│   ├── objc.ts          # minimal Objective-C runtime over bun:ffi (typed objc_msgSend, main-thread calls)
│   └── store.ts         # settings.json merged over the defaults + open/create the scratch file
├── cli/panqe.ts         # the `panqe` command (standalone; run by the app's Bun)
├── mainview/            # webview UI, served as views://mainview/
│   ├── index.html       # page shell
│   ├── index.css        # Erisevka @font-face, cog button, settings error line
│   ├── index.tsx        # React shell, bundled to index.js
│   ├── clipboard.ts     # clipboard helper for Copy All and output panel copy
│   ├── editor.ts        # CodeMirror editor: one state (text + undo) per file, settings.editor, keys
│   ├── languages.ts     # CodeMirror language support per languageForPath id, fenced Markdown code
│   ├── palette.tsx      # quick file switcher & creator (Cmd+P)
│   ├── theme-palette.tsx # live-preview theme switcher (Opt+Cmd+T)
│   ├── rpc.ts           # Electroview RPC
│   ├── lsp.ts           # @codemirror/lsp-client over RPC: hover types, completions, signature help
│   ├── saver.ts         # saving: autosave (autoSave/autoSaveDelay), Cmd+S, unsaved-edits state
│   ├── output.tsx       # run/check output panel: streamed stdout/stderr, stop, exit code
│   └── themes/          # the 25 overload VS Code themes (JSON, MIT); loader.ts loads them on demand and codemirror.ts compiles them
└── shared/              # RPC types, default-settings.json, theme ids, extension -> language map, cloud paths, shortcuts
assets/fonts/            # Erisevka for the editor and Erisevka Term for sketch labels (OFL)
assets/icon.svg          # primary app icon, regenerate assets/icon.iconset with hutch scripts/render-icon.ts
schemas/                 # JSON Schemas for settings.json, keybindings.json, snips.json, and providers.json
install.sh               # macOS Apple Silicon installer (downloads latest GitHub Release DMG)
electrobun.config.ts     # app config; copies the page, CSS, fonts, and themes into the view
hutch.config.ts          # scripts + pinned Electrobun version
test/                    # bun tests (`hutch test test/`)
```

## Settings file

`settings.json` (Cmd+, or the cog) is looked up once at launch, first match wins:

1. `$PANQE_HOME/settings.json` when `PANQE_HOME` is set, created there when missing.
2. `$XDG_CONFIG_HOME/panqe/settings.json` (`~/.config/panqe/settings.json` when `XDG_CONFIG_HOME` is unset), if the file exists.
3. `~/Library/Application Support/dev.pk.panqe/<channel>/settings.json` (`stable`, `dev`, …).

Apps opened from Finder, the Dock or Spotlight don't see shell variables, so `PANQE_HOME` and `XDG_CONFIG_HOME` only apply when panqe is launched from a terminal (or after `launchctl setenv PANQE_HOME …`, until logout). To use `~/.config` everywhere, move the file there:

```sh
mkdir -p ~/.config/panqe
mv ~/Library/Application\ Support/dev.pk.panqe/stable/settings.json ~/.config/panqe/
```

JSON Schemas live in `schemas/settings.schema.json`, `schemas/keybindings.schema.json`, `schemas/snips.schema.json`, and `schemas/providers.schema.json`. Panqe provides built-in schema autocomplete and hover docs automatically when editing `settings.json`, `keybindings.json`, `snips.json`, `providers.json`, or any `.json` file referencing those `"$schema"` URIs (and adding `"$schema"` also enables validation in external editors):

```json
{
  "$schema": "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/settings.schema.json"
}
```

Choose **App icon** in the settings header to change the macOS Dock icon immediately. The `appIcon` setting accepts `primary` (Counterform aperture, the default), `secondary` (Pixel craft), or `tertiary` (Swiss obsidian). Panqe reapplies the choice at launch. Finder keeps the bundle icon.

### Markdown preview appearance

The full and split previews for Markdown and MDX follow the editor’s font, size, weight, letter spacing, and line spacing. Colors follow the active theme. To use a different reading font, add a `markdownPreview` section to `settings.json` (Cmd+,) and save.

```json
{
  "markdownPreview": {
    "fontFamily": "Georgia, serif",
    "fontSize": 17,
    "lineHeight": 27,
    "headingFontFamily": "system-ui, sans-serif",
    "headingFontWeight": 600,
    "headingScale": 1.1,
    "padding": { "horizontal": 28 }
  }
}
```

All keys are optional. Headings use the preview font by default. Inline code and code blocks keep `editor.fontFamily` unless you set `codeFontFamily`. Sizes and padding are in pixels. `headingScale` multiplies all heading sizes, and `headingLineHeight` multiplies each heading’s font size. Zoom scales the preview and source together.

## Toggle shortcut

`window.toggle` in keybindings.json (default `Shift+Ctrl+Opt+Cmd+<`) works from any app: it brings panqe to the front, or hides it when it is already in front, giving the keyboard back to the previous app. `""` turns it off. The key is the one that types that character in the keyboard layout active at launch (or when keybindings.json is saved), so `<` is the key left of Z on a Finnish layout and Shift+, on a US one.

Panqe registers a Carbon hotkey (`src/bun/hotkey.c`, compiled at launch by `bun:ffi`'s `cc`). It needs no Accessibility permission, and the key press doesn't reach the app in front. Electrobun's `GlobalShortcut` also uses Carbon, but its fixed key table omits `<`.

## Running files

`run.code` in keybindings.json (default `Opt+R`) runs the open `.ts`, `.mts`, `.js`, `.mjs`, `.tsx` or `.jsx` file — or, in a Markdown file, the fenced `ts`/`tsx`/`js`/`mjs`/`jsx` code block under the cursor (or the only one in the file) — with the Bun that ships inside the app. A resizable panel at the bottom streams its stdout and stderr (stderr in red), then shows the exit code and time. It has `copy` and `stop` buttons, and × (or `Esc` inside the panel) stops the run and closes the panel. Running again stops the previous run.

- **Text that runs:** the editor's, unsaved edits included. A local file without unsaved edits runs as is, from its folder. With unsaved edits (or a Markdown fenced block), a hidden copy runs next to it (`.name.panqe-run-N-<unique-id>.<ext>`, deleted afterwards), so relative imports and `node_modules` resolve the same. Cloud files run from a temp folder.
- **Environment:** the app's own, which is not your shell's PATH. Output past 2 MB isn't shown.
- **`runOnSave`:** `true` runs the file (or active/sole runnable Markdown code block) after each save, autosaves included. `"outputOpen"` does so only while the output panel is open. Missing or `false` turns it off.

## Command line (`panqe`)

The stable app installs `~/.local/bin/panqe` at launch: a small shell script that runs `Contents/Resources/app/cli/panqe.ts` with the app's own Bun. Add `~/.local/bin` to `PATH` to use it. It won't overwrite a `panqe` that it didn't write. The command talks to the running app over a unix socket (`panqe.sock` in the app's data folder, mode 600). If the app isn't running, the command starts it first.

```sh
panqe                    # open panqe (or bring it to the front)
panqe -o notes/today.md  # open a file, creating it if missing (like `nvim foo.txt`)
panqe -o ./package.json  # open package.json in the current directory
panqe -t                 # open the tasks view
panqe -p r2              # switch the workspace: local, r2 or gdrive (gcloud works too)
panqe ls [dir]           # list the workspace (folders first, with a trailing /)
panqe mkdir <dir>        # create a folder
panqe rm [-r] <path>     # remove a file (-r: a folder and everything in it)
panqe tasks ls           # list task lists with numbered tasks
panqe tasks rm <index>   # remove the task numbered by `tasks ls`
```

- **Workspace:** without `-p`, commands use the window's current workspace. With `-p`, `ls`/`rm`/`mkdir`/`tasks` use that provider for that one command only; `-o`/`-t` and a bare `-p` also switch the window.
- **Paths** are relative to the workspace root by default. With `-o`, use `./`, `../`, `~/` or an absolute path to open or create a local file anywhere. This switches the window to local and leaves the workspace root unchanged. The `ls`, `mkdir` and `rm` commands still require paths inside the workspace.
- **Exit codes:** `2` for a usage error, `1` for any other failure.

## TypeScript language server

In `.ts`, `.tsx`, `.js` and `.jsx` files (local and cloud), and in a Markdown file's `ts`/`tsx`/`js`/`jsx` fences, hovering a name shows its inferred type and docs. Completions come from the language server, and signature help appears while typing call arguments. The server sees a Markdown file as one TypeScript file (`.<name>.md.panqe.ts`, or `.tsx` when a fence is JSX), which isn't written to disk. Prose is blanked out, so the code keeps its lines and columns. Each fence gets its own scope, as it runs on its own. Fences with `import`/`export` share the top level, so their imports resolve from the Markdown file's folder. The server is TypeScript 7's native `tsc --lsp`, which ships inside the app (`Contents/Resources/app/typescript`). It starts the first time such a file is opened, in about 10 ms. Local files resolve their own `tsconfig.json` and `node_modules`. The server stops three minutes after the window is hidden, to free its memory (often 100–300 MB in a project), and starts again when the window is shown. Completions list the names in scope. `"editor": { "autoImports": true }` in settings.json adds exported names from other files and packages. Choosing one types only its name, so write the import yourself. `PANQE_LSP_LOG=1` logs the server traffic to stdout. `"editor": { "languageServer": false }` in settings.json turns it off and stops the server.

## Document tools

- **[HTTP playground](docs/http.md)**. Set a shared base URL in a `.http` file, add requests with **+ Request** and switch between their drafts and responses. Use **Send** or `Opt+R`. Credentials entered in **Auth** and response history stay in memory.
- **[Dynamic Markdown and scripting](docs/dynamic-markdown.md)**. A named block such as `~~~ts #users` can export data for `{{users.total}}` or `{{users.rows | table}}` in preview. Call `await panqe.http("users.http")` from trusted code to use a saved request. Scripts run with your user account's permissions.
- **[Sketch connectors](docs/connectors.md)**. Draw arrows between shapes on the same layer to keep them attached while rearranging the drawing.
- **[Task templates](docs/task-templates.md)**. Save a task from its **…** menu. Choose **from template…** when adding a task to reuse its folder with a fresh checklist.
- **Prompt forms**. Write a prompt such as `Explain {{topic}} to {{audience}} in one paragraph about {{topic}}.` Choose **edit: fill prompt template** in the command palette (`Cmd+Shift+P`). Fill each field once and choose **Copy prompt**. The editor keeps your original text. Untouched fields keep their placeholders. Assign a shortcut with `prompt.fill`.
- **Data tables**. Open a CSV file or JSON array and choose **view: data table** (`view.dataTable`). Click a header to cycle through ascending, descending and source order. Filter across columns and click a cell to edit its original row. Press Enter to apply or Escape to cancel. Saving, switching files or leaving the table applies a valid edit. Invalid JSON keeps the cell open until you correct or cancel it. Choose **Source** to return to the text. Sorting and filtering only affect the view. Panqe detects commas, semicolons or tabs from the CSV header, ignoring separators inside quotes. JSON supports arrays of objects, arrays of rows or scalar lists. Enter a JSON value, including quotes around strings. A dash indicates a missing field. Add new fields in the source.
- **Paste images**. Paste a PNG, JPEG, GIF or WebP up to 8 MiB into a Markdown or MDX editor. If the clipboard also contains plain text, Panqe pastes the text. Otherwise it saves a separate `panqe-image-….svg` beside the note and places the cursor after the relative link. These attachments stay out of file and task navigation. The SVG wraps the original bytes so images survive text-based sync and task copies. Move the cursor off the link to see it in preview. Deleting the link leaves the file intact.

## Scratchbook & prompt templating

- **Keybindings (`keybindings.json`):** every app, task, workspace, and editor command is configurable in `keybindings.json` right next to `settings.json` (open via `settings: open keybindings` in `Cmd+Shift+P` or `panqe → keybindings…`), backed by `schemas/keybindings.schema.json` with live autocomplete and hover docs. All `edit.*` actions support two-stroke chords (like `Cmd+K Cmd+L`). Set any action to `""` to disable it. Press `Cmd+W` (`file.close`) to close open overlays, the output panel, or Markdown preview; close `settings.json`, `keybindings.json`, `snips.json`, or any task view and return straight to your scratch file; or hide panqe when already on scratch (prompting if unsaved).
- **Snips (`snips.json`):** VS Code-style text snippets with live autocomplete (`$1`, `${1:default}`, mirrored tabstops, `${1|a,b,c|}` choices, `$0`, and variables like `$TM_FILENAME`, `$CURRENT_YEAR`, `$UUID`, and regex transforms). Loaded and merged in precedence order: Google Drive `snips.json` → Cloudflare R2 `snips.json` → local `<local.workingDirectory>/snips.json` (default `~/.panqe/snips.json`), so R2 overrides Google Drive and local overrides both. Each snippet supports optional `info`, `scopes` (`"*"` global or extensions like `["ts", "js"]`, also active inside matching Markdown code fences), and `text` (string or array of lines), backed by `schemas/snips.schema.json`. Open any layer or reload anytime via `panqe → snippets…` or `snips: open (local)`, `snips: open (r2)`, `snips: open (gdrive)`, and `snips: reload` in `Cmd+Shift+P`.
- **Task lists** live under `<workspace>/tasks/<list>/` in local and cloud workspaces. `Opt+B` opens the Tasks sidebar and your last task file. Press it again to return to scratch. Choose **collapse all** to see each list and its progress, then **expand all** to compare tasks across lists. Click the arrow beside one list to browse it without changing the open file. With a list or task name focused, use Up and Down to move, Right to expand, and Left to collapse. `Opt+T` finds lists by list or task name. Use **+ today** for a dated list.
- **Tasks and sub-tasks**. Click **+** beside a list to add a task. Open a task or expand its arrow to see the Markdown checkboxes in `<task>.md`. Click a sub-task to jump to its line or check it off in the sidebar. The **…** button offers **+ sub-task**, **+ file**, and **delete**. `Opt+Shift+T` adds a task, `Opt+D` toggles completion, and `Cmd+1` through `Cmd+9` jump to tasks in the active list.
- **Sketch**. Press `Opt+S` to open the last drawing or choose a sketch in Files. The canvas fills the editor. Hover over the bottom toolbar for shortcuts. Pick a foreground color from the six swatches or the color picker. Save with `Cmd+S` or enable autosave. The checkmark or `Opt+S` returns to scratch.
- **Screenshots**. Press `Cmd+V` to paste an image up to 8 MB onto the selected visible, unlocked layer. The image is embedded in the SVG. Press `V` to move it or `E` to erase it.
- **Highlighter**. Press `H` and drag over a screenshot or drawing. The rectangular tip draws broad horizontal strokes and narrow vertical ones. It starts yellow at width 24 and 40% opacity. It remembers its own color and width when you switch tools.
- **Pens**. Press `P` for a uniform line or `B` for the artistic pen. The artistic pen follows stylus pressure and tapers at the end of a stroke. With a mouse, downstrokes are heavier than upstrokes. The first quarter of the width slider covers 1–4, the next quarter covers 4–10 and the second half covers 10–40. The slider and arrow keys change the width by 0.1 from 1 to 10, by 0.5 from 10 to 20 and by 1 from 20 to 40.
- **Smoothing**. Click the curve icon or press `S` to toggle smoothing for all three pens. Hold the icon or focus it and press Down to adjust the level from 1% to 100%. Moving the slider enables smoothing. Smoothing starts off at 50% and remembers your chosen level when toggled.
- **Snap to shapes**. Hold the curve icon and check **Snap to shapes** below the slider. A dot on the icon shows when snapping is on. Draw a circle, rectangle, triangle or straight line in one stroke and lift the pen to snap it to shape with the selected color and width. Close the loop or leave a small gap. Other strokes stay freehand. Snapping starts off and works with or without smoothing.
- **Tools**. Press `A` for arrow, `T` for text, `V` for move or `E` for eraser. Open **shapes** for box (`R`), ellipse (`O`), triangle (`Y`), diamond (`D`) or line (`L`). Move highlights the mark under the pointer. Drag to reposition it or double-click a label to edit it. Press Enter to place a label or Escape to cancel. Remap the `sketch.*` shortcuts in `keybindings.json`. They pause while you type.
- **Grid and history**. Press `G` or click the grid icon to toggle dots for this session. The grid and transparency checkerboard stay out of the SVG. Layers and History scroll independently on the right. Click the stack or clock icon to collapse or expand each list. The undo and redo arrows stay available when History is collapsed. You can also click a history step or press `Cmd+Z` and `Cmd+Shift+Z`.
- **Layers**. New sketches start on Layer 1 above a regular Background layer filled with the editor theme color. Click a thumbnail to select a layer or double-click its name to rename it. The front layer appears first. Use the plus to add layers, and the chevrons to reorder them. You can hide, lock or delete layers, including Background. Keep at least one layer. Each layer can have a fixed fill, the editor theme color or a transparent background. Removing a fill preserves the marks. Drawing, moving, erasing and clearing affect the selected layer.
- **Sketch files**. Each workspace starts with `scratch.sketch.svg`. Run `sketch: new` in the command palette to name a drawing. Panqe remembers the last sketch per workspace while running. Each layer is an SVG group. Existing drawings retain their saved background. The SVG records the fill used at the last edit for other viewers. Text uses the bundled Erisevka Term font. Other SVG viewers can substitute a monospace font if Erisevka Term is unavailable. Other tools can display the SVG, but re-exporting may change the markup and make Panqe open it as text. Keep the `.sketch.svg` suffix when renaming. Ordinary SVGs and sketches with unsupported markup open as text.
- **New items**. At the bottom of Files, enter a name, choose **file** (default), **sketch**, **http** or **task**, then press Enter or click **+**. Sketch and HTTP add `.sketch.svg` and `.http` automatically. For a task, choose a list or type a new list name.
- **Files and navigation**. `Cmd+Shift+E` toggles Files and returns to scratch if a task was open. Type to filter, use the arrows to browse, and press Enter to open a file or Escape to clear the filter. Right-click a file and choose **Rename** to edit its name. In Tasks, `Opt+J` and `Opt+K` move down and up through visible list headings, tasks, Markdown checkboxes and extra files. `Opt+-` folds or unfolds the current task, or the list on its overview. Folded headings stay reachable and their contents are skipped. In Files, `Opt+J` and `Opt+K` move through workspace files. Drag the sidebar edge to resize it, or double-click to reset. With the edge focused, use Left, Right, and Enter.
- **Last-saved & cloud sync status:** a quiet bottom-right indicator displays time since last save (`saved 5m ago` / `unsaved · 5m ago`, full timestamp on hover) and switches to a pulsing sync indicator + top progress hairline whenever cloud operations are in flight.
- **Quick file switcher & Command Palette (`Cmd+P` / `Cmd+Shift+P`):** `Cmd+P` switches between or creates files in the active workspace (`local`, `r2`, or `gdrive`). Typing `>` (or pressing `Cmd+Shift+P`) opens the unified command palette with all panqe actionables (`settings`, `run`, `file: new`, `sketch: new`, `http: new`, `file: rename`, `workspace: local/r2/gdrive`, `view: markdown preview`, …) and CodeMirror editor actions, with live keybindings shown alongside active indicators.
- **Run single or all Markdown blocks (`Opt+R` / `Opt+Shift+R`):** `run: code` runs the active file or Markdown fence under the cursor; `run: all code blocks` (`Opt+Shift+R`) runs every runnable JS/TS code block in a `.md` / `.mdx` file sequentially (aggregating `bun:test` suites into one collapsible panel).
- **Multi-char Vim `t`-style jump motion (`Cmd+J` / `Cmd+Shift+J`):** press `Cmd+J` (forward) or `Cmd+Shift+J` (backward) and keep typing characters—candidates highlight live across the visible viewport and the cursor jumps automatically to the start of the match the moment only one match remains (`Tab` cycles, `Enter` jumps early, `Esc` cancels).
- **Go to Symbol / Outline (`Cmd+Shift+O` or `@` in palette):** jump to Markdown headings & code blocks, JS/TS functions/classes/types/tests, or JSON keys.
- **Markdown preview (`Cmd+Shift+V`):** opens an editable, full-width view of `.md` and `.mdx` files. Type directly in the rendered document. The line you edit reveals its Markdown syntax. Choose **split** to edit the source and preview side by side with shared undo and autosave. Fenced code blocks have a language header and **copy** button for the code alone. JS/TS blocks also have **run**. The preview supports GFM tables, clickable checkboxes and `{{placeholder}}` pills.
- **Collapsible test output:** `bun:test` runs render a green/red collapsible summary panel (e.g. `2/2`) with single-line test items that expand to show failure diffs and stack excerpts (plus a `raw` toggle).
- **Code folding (`Cmd+K Cmd+L` / `Cmd+K Cmd+0` / `Cmd+K Cmd+J`):** collapse and expand functions, JSON objects, and Markdown sections via keyboard-layout-friendly chords (all customizable in `keybindings.json`), hover-revealed fold gutter chevrons, or Command Palette fold actions.
- **Insert a blank line:** `Cmd+Enter` adds a line below the cursor. `Cmd+Shift+Enter` adds one above and places the cursor at the same indentation.
- **Word wrap toggle & line sorting (`Opt+Z` / `Opt+Shift+S`):** toggle soft word wrap on the fly without editing `settings.json`, and sort lines ascending/descending or remove duplicate lines in the current selection (or entire file).
- **Theme switcher (`Opt+Cmd+T`):** search and live-preview all 25 Overload themes; `Enter` persists to `settings.json`, `Esc` reverts.
- **Format & type-check (`Cmd+Shift+F` / `Cmd+Shift+K`):** `Cmd+Shift+F` formats `.md`/`.mdx` (including embedded code blocks), `.ts`/`.js`/`.tsx`/`.jsx`, `.json`/`.jsonc`, `.css`, `.html`, `.yaml` via `bun fmt` (and pretty-prints JSON selections); `Cmd+Shift+K` runs `bun check` on JS/TS files and embedded Markdown code blocks with line numbers mapped back to the `.md` file. The checker uses project declarations first and falls back to bundled Bun and Node.js types for built-ins such as `bun:test`, `bun:sqlite`, and `node:fs`. When using the bundled fallback, panqe checks your code and skips internal checks of declaration files for compatibility with older Node.js types. Third-party packages still need to be available in the project.
- **Font size zoom & UI font size (`Cmd+=` / `Cmd+-` / `Cmd+0`, `uiFontSize`):** temporarily scale editor font size and line height proportionally, or reset to `settings.json`. Top-level `uiFontSize` (default `12`) scales all UI chrome (palette, task sidebar, output panel, and status indicators).
- **Template placeholders (`{{name}}`):** subtly highlighted in Markdown and plaintext; press `Cmd+Shift+]` / `Cmd+Shift+[` (or `Alt+Tab` / `Alt+Shift+Tab`) to jump to and select the next/previous placeholder.
- **Prompt & Markdown helpers:** `Cmd+Shift+C` copies the whole document without changing your selection (with word/char stats); `Opt+Shift+E` wraps the selection in a fenced code block; selecting text in Markdown and typing `` ` `` wraps it in inline code; `Cmd+B`, `Cmd+I`, and `Cmd+Shift+X` toggle **bold**, _italic_, and ~~strikethrough~~ around a selection or word; `Opt+D` toggles `- [ ]` / `- [x]` Markdown checkboxes on any line or selection (and live-syncs in task lists); and `Cmd+Click` opens HTTP(S) URLs directly from the editor.
- **Window behavior:** window position and size persist across launches. Optional top-level settings `alwaysOnTop` (also in `window → toggle float on top`) and `allWorkspaces` let panqe float above other windows and follow you across macOS Spaces. Editing `settings.json` displays its active path on disk at the top (click to copy).
- **Auto-updates:** stable builds check GitHub Releases in the background (`autoUpdate`, on by default) and download updates automatically, showing a quiet bottom-left **restart to update** button when ready (respecting unsaved edits). You can also trigger a check anytime from `panqe → check for updates…` or `app: check for updates` in the Command Palette.

## Cloud storage (`gdrive` / `r2`)

With `cloud` in settings.json (`provider`: `"gdrive"` or `"r2"`, `workingDirectory` as a folder/prefix path, `defaultFilename`), a cloud button shows at the top right (`Cmd+Shift+D` switches between local and cloud from the keyboard). For `gdrive`, click it to sign in through the browser; `r2` connects directly using its credentials in `providers.json`. Once connected, it switches between local and cloud files, creating missing folders/objects. If a cloud file changed elsewhere while you have unsaved edits, the notice offers both `⌘S` (overwrite) and **reload** (pull the remote copy as an undoable edit).

Provider credentials are loaded at runtime from `~/.config/panqe/providers.json` (or `$PANQE_HOME/providers.json` / `$XDG_CONFIG_HOME/panqe/providers.json`) — never bundled into the app binary:

```json
{
  "$schema": "https://raw.githubusercontent.com/panukettu/panqe/main/schemas/providers.schema.json",
  "gdrive": { "client_id": "...", "client_secret": "..." },
  "r2": {
    "account_id": "...",
    "bucket": "...",
    "access_key_id": "...",
    "secret_access_key": "..."
  }
}
```

Either key is optional (`gdrive` also accepts Google's raw `{"installed": {"client_id", "client_secret"}}` shape). Changes to `providers.json` are picked up automatically without rebuilding or restarting.

Electrobun API docs: <https://framework.blackboard.sh/electrobun/apis/> (not Electron).

## Editor options

settings.json's `editor` section; any other key is an error. Defaults are in `src/shared/default-settings.json`.

| Key                   | Default                               |                                                                             |
| --------------------- | ------------------------------------- | --------------------------------------------------------------------------- |
| `fontFamily`          | `"Erisevka, ui-monospace, monospace"` | CSS font-family list                                                        |
| `fontSize`            | `13`                                  | pixels                                                                      |
| `fontWeight`          | `400`                                 | 1–1000 (bundled Erisevka has 350, 400, 450, 600 and 700)                    |
| `lineHeight`          | `23`                                  | pixels per line                                                             |
| `letterSpacing`       | `0`                                   | pixels between characters                                                   |
| `fontLigatures`       | `true`                                | the font's programming ligatures                                            |
| `fontSmoothing`       | `"auto"`                              | `"auto"` (CoreText smoothing) or `"antialiased"` (grayscale)                |
| `lineNumbers`         | `true`                                |                                                                             |
| `wordWrap`            | `true`                                | wrap long lines at the window edge                                          |
| `tabSize`             | `2`                                   | columns per tab and indent level, 1–16                                      |
| `insertSpaces`        | `true`                                | indent with spaces, or tabs when `false`                                    |
| `padding`             | `{ "top": 6, "bottom": 30 }`          | pixels above the first line and below the last                              |
| `highlightActiveLine` | `true`                                | shade the cursor's line                                                     |
| `cursorStyle`         | `"underline"`                         | `"line"`, `"underline"` or `"block"`                                        |
| `cursorWidth`         | `2`                                   | pixels: the line's width or the underline's thickness                       |
| `cursorBlinkRate`     | `1200`                                | milliseconds per blink; `0` doesn't blink                                   |
| `smoothCaret`         | `true`                                | glide the cursor (80 ms) instead of jumping                                 |
| `scrollPastEnd`       | `false`                               | let the last line scroll to the top                                         |
| `closeBrackets`       | `true`                                | type the closing bracket or quote too                                       |
| `autocomplete`        | `true`                                | suggest keywords and names from the file                                    |
| `languageServer`      | `true`                                | TypeScript hovers, completions and signature help; `false` stops the server |
| `autoImports`         | `false`                               | also suggest names that other files and packages export                     |
| `jumpMode`            | `"auto"`                              | jump motion scope: `"auto"`, `"full"` or `"directional"`                    |
| `scrollbarSize`       | `8`                                   | pixels; `0` hides scrollbars                                                |

### Formatter options (`formatter`)

Optional `formatter` section in `settings.json` (empty `{}` by default) configures `bun fmt` (`Cmd+Shift+F`). Shared options go at the top level and can be overridden per language (`typescript`, `tsx`, `javascript`, `jsx`, `markdown`, `json`, `css`, `html`, `yaml`; `tsx` inherits from `typescript` and `jsx` from `javascript`). Indentation defaults to `editor.tabSize` / `editor.insertSpaces` unless `tabWidth` or `useTabs` is set.

```json
{
  "formatter": {
    "printWidth": 100,
    "singleQuote": true,
    "typescript": { "semi": false },
    "markdown": { "proseWrap": "always", "printWidth": 80 }
  }
}
```

Keys: Cmd+S saves, Cmd+K Cmd+C (or Cmd+K C) toggles a line comment, Cmd+F opens find and replace, Cmd+G / Cmd+Shift+G go to the next and previous match, Cmd+D selects the next occurrence, Cmd+Alt+G goes to a line, Cmd+Z / Cmd+Shift+Z undo and redo, Tab indents.

The editor is CodeMirror 6. Highlighting (extensions in `src/shared/languages.ts`): TypeScript, JavaScript (and their JSX), Markdown (with `ts`, `js`, `json`, `sh` code blocks), JSON and shell. The themes' colours come from their VS Code `tokenColors`: each CodeMirror highlight tag gets the TextMate scope path VS Code's grammars give that kind of token, resolved like vscode-textmate does, so a theme rule colours the same kinds of tokens as in VS Code (the parsers differ, so token boundaries can).

## Review fixes and verification

Closing the window or quitting checks all retained documents, including a dirty file hidden behind settings. Save waits for writes and script cleanup; a failed save or cloud conflict keeps the window open. Cancel restores editing. Discard explicitly abandons the remaining edits.

The editor retains the current local and cloud documents, the active config file, unsaved or in-flight documents and the most recent sketch per workspace. Sketch undo history survives switching to scratch and back while the app runs. Autosaves coalesce behind a slow write; explicit manual saves retain their order. Text is read from the editor when a snapshot is needed, rather than on every keypress.

```sh
hutch test test/
hutch scripts/verify-app.ts
hutch scripts/verify-app.ts --discard
```

The native app check uses a separate app identity, synthetic files and a dedicated toggle shortcut. It simulates dialog choices and an aborted update, then checks the real editor, save RPC, filesystem writes, script runner and shutdown events. Reports go under `reports/`, which survives release packaging.

Note: the cloud checksum-before-upload check is not atomic against a concurrent remote writer between checksum and upload (see `scripts/reproduce-cloud-race.ts`).
