# Panqe memory and editor performance

Measured on 17 December 2026 on an Apple Silicon Mac running macOS 15.8.3. The baseline is Panqe 0.10.0 (`db34f04`). The candidate keeps the native TypeScript 7.0.2 language server active.

**The 30–40% target remains open.** The original live reading of 314 MiB implies a target near 188–220 MiB. The installed app later measured 301 MiB without changes. The comparisons below use controlled runs on both builds. A fresh scratchpad and an edited one have different memory costs.

## Memory after hiding and quitting

Measured on 30 December 2026: 0.14.1 (`e008bfe`) against 0.15.0, the same release-mode check app and synthetic files, one app at a time and alternating.

| Workload                                                         |    0.14.1 |  0.15.0 |
| ---------------------------------------------------------------- | --------: | ------: |
| Fast scrolling, then hidden: reclaimable memory in WebContent    | 1,386 MiB | 310 MiB |
| The same: free memory gained by quitting                         | 1,731 MiB | 672 MiB |
| The same: footprint                                              |   285 MiB | 307 MiB |
| Panqe's own source, hidden: footprint                            |   392 MiB | 222 MiB |
| The same: TypeScript server while editing, highest sample        |   233 MiB | 203 MiB |
| 1.8 MB of script output left open: footprint                     |   234 MiB | 218 MiB |
| The same: time until the output is shown                         |    410 ms |  135 ms |
| 60 JSON responses of 0.9 MB, after garbage collection: footprint |   238 MiB | 209 MiB |

The scrolling and output rows average two launches per build, the others are one launch each. The test shortened the wait before the TypeScript server stops to two seconds.

- **Scrolled-past tiles.** WebKit paints a page in tiles. After fast scrolling it holds up to 1.4 GiB of them, and a window hidden soon after keeps them until quit. macOS can reclaim them under pressure, so `footprint` leaves them out, but quitting then frees well over 1 GB. Making the scrollers invisible for 500 ms after hiding drops most of them (`src/mainview/release-tiles.ts`). `display: none` didn't.
- **TypeScript server.** It stops three minutes after hiding. Restarting took 36 ms for a scratchpad and 120–242 ms for projects.
- **Auto-imports** are off by default. They made up 24,644 of 25,720 suggestions in one recorded reply from a larger project, and accepting one never added its import.
- **Long text.** The output panel shows the last 200,000 characters or more and a response its first 200,000, each with a button for the rest.
- **Not kept: smaller copies of pasted screenshots.** A headless test saved 269 MB for five Retina screenshots. In the app, memory settled at the same level within noise, open or hidden, so the change was left out.

## Current recommendation

Use `GOGC=35` for the TypeScript server and honor any existing override. In the [small scratchpad comparison](#follow-up-on-small-scratchpads), this saved 7–9 MiB over the initial setting of 50 after sustained editing. Edit and frame timings were similar. The median first sync, hover and completion took 7.5 ms longer. In a short 12-edit session the saving was only 2.2 MiB. Lowering the setting to 25 saved another 1.1 MiB in that session and increased server CPU time by about 30%.

## Initial results at GOGC=50

The measurements in this section and the original tests below used the first candidate with `GOGC=50`. The follow-up isolates the effect of the server settings.

| Workload                                          |            0.10.0 | Candidate | Change |
| ------------------------------------------------- | ----------------: | --------: | -----: |
| TypeScript, 10 seconds after opening              |         182.6 MiB | 178.9 MiB |  -2.0% |
| TypeScript, after editing                         |         271.8 MiB | 256.5 MiB |  -5.6% |
| TypeScript, after hiding                          |         264.9 MiB | 249.5 MiB |  -5.8% |
| TypeScript server alone after editing             |         136.9 MiB | 123.4 MiB |  -9.8% |
| Markdown with a TypeScript fence, after editing   |         286.3 MiB | 269.8 MiB |  -5.8% |
| Markdown with a TypeScript fence, after hiding    |         286.0 MiB | 269.2 MiB |  -5.9% |
| TypeScript server in Markdown alone after editing |         147.5 MiB | 126.6 MiB | -14.2% |
| Markdown WebContent alone after editing           |          59.0 MiB |  62.0 MiB |  +5.1% |
| TypeScript edit dispatch, median                  |            4.0 ms |    4.0 ms |  +0.0% |
| TypeScript sync + hover + completion, median      |           26.5 ms |   37.0 ms | +39.6% |
| TypeScript sync + hover + completion, p95         |           42.0 ms |   42.0 ms |  +0.0% |
| Markdown edit dispatch, median                    |           24.0 ms |   19.0 ms | -20.8% |
| Markdown sync + hover + completion, median        |           37.0 ms |   25.0 ms | -32.4% |
| Markdown sync + hover + completion, p95           |           42.0 ms |   39.0 ms |  -7.1% |
| Extra CSS on the second theme preview cycle       | 31,358 characters |         0 |  −100% |

Component rows are included in app totals. Markdown WebContent grew by about 3 MiB. Server savings outweighed that increase. Individual post-edit totals in MiB were 285.4 / 271.8 / 267.0 → 256.8 / 256.0 / 256.5 for TypeScript and 287.0 / 285.6 → 268.3 / 271.2 for Markdown. Timing includes WebKit scheduling and RPC, and varies across launches.

The short TypeScript runs showed a slower median for the candidate. To check that result, I repeated the test with 200 edits per launch and 20–60 ms pauses, alternating the order of the builds across two pairs. Over 400 requests per build, median sync + hover + completion took **31.0 → 31.0 ms**, mean 31.4 → 31.6 ms and p95 40.0 → 40.0 ms. The longer test did not reproduce the short-run slowdown.

## Changes in the first candidate

- Applied `GOGC=50` to the language server only, honoring an existing setting. More frequent garbage collection can cost CPU on larger projects. No fixed heap or core limit. [Go GC guide](https://go.dev/doc/gc-guide#GOGC)
- Decoded complete LSP frames without an intermediate buffer and stopped retaining paths after editor eviction.
- Skipped fence-language scans on ordinary single-line edits. Built masked documents from runs of spaces and code. Across 20,000 generated inputs the masks matched 0.10.0. In a separate Bun test on the Markdown fixture, masking averaged 3.32 → 0.26 ms per call (median of three 200-call runs).
- Reused compiled themes on demand, bounded by 25 bundled IDs. This retains more compiled objects after browsing many themes but prevents duplicate CSS. Skipped unchanged keymap and task sidebar updates.

## Initial measurement and tradeoffs

Both builds used the isolated native check app with a production webview, default window, synthetic files outside the repo, and autosave and updates off. A temporary probe performed 40 single-space appends, each followed by a real LSP sync, hover and member completion, then a 40 ms pause. The TypeScript file ended at 100 characters. The Markdown file ended at 230,110 characters with a TypeScript fence and 2,000 lines of prose.

macOS `footprint` measured the launcher, Bun, TypeScript, WebContent, GPU and Networking processes attributed to the test launcher. Each stage used three samples 600 ms apart, starting about 10 seconds after launch, 8 seconds after editing, and 7 seconds after hiding. Values are medians per launch, then across three TypeScript and two Markdown launches per build. Timings pool all 40 edits per launch. The theme check previews five themes up and back twice with the keyboard.

In five direct server runs per configuration, median warm request time was 0.84 → 0.85 ms and first hover was 23.29 → 25.01 ms. A one-core, 48 MiB soft limit with `GOGC=25` raised warm p95 to 27 ms. Forced `custom/runGC` saved under 2 MiB in the default and selected configurations. Precompiling the hotkey helper saved about 1.2 MiB in isolation and would add a native packaging step. These experiments were left out. Fonts, WebKit preferences, refresh rate, type acquisition and auto-imports were unchanged in that version.

## Follow-up on small scratchpads

The editor starts TypeScript on demand. A fresh session with plain notes or task lists and no JS/TS fences never starts the server. These settings affect only the server, including when it stays resident after switching back to notes.

### Editor responsiveness

| GOGC | Server in TypeScript | Server in Markdown | Edit p95 | Next frame callback p95 | First LSP median | Later LSP p95 |
| ---: | -------------------: | -----------------: | -------: | ----------------------: | ---------------: | ------------: |
|  100 |            150.7 MiB |          152.4 MiB |     6 ms |                    8 ms |          49.0 ms |         40 ms |
|   50 |            126.3 MiB |          126.0 MiB |     6 ms |                    7 ms |          47.0 ms |         40 ms |
|   35 |            117.4 MiB |          118.7 MiB |     6 ms |                    7 ms |          54.5 ms |         40 ms |
|   25 |            113.2 MiB |          115.4 MiB |     7 ms |                    8 ms |          63.0 ms |         40 ms |

All runs used the same optimized native app with only the server environment varied. Each launch applied 80 edits to a comment in a two-line snippet or the same snippet fenced inside a short note (143 and 613 characters at the end). Each edit included a cursor move, a sync, hover and member completion, then a 20–60 ms pause. Each configuration used three launches per file type, except the follow-up at 35 with two per type. Three trial launches with a parent tsconfig were discarded and repeated outside the project.

Edit time covers the synchronous CodeMirror dispatch. The frame measurement ends at the next WebKit animation callback and excludes hardware input and display latency. LSP time includes the round trip through Bun, measured separately from editor dispatch. Initial LSP requests are separated because the first completion incurs extra work. Server memory is the median of three physical footprint samples starting 1.4 seconds after editing, then the median across launches.

### Quick tests

|    GOGC | Server after 12 edits | Initial hover | First completion | Server CPU |
| ------: | --------------------: | ------------: | ---------------: | ---------: |
| Default |             109.0 MiB |       22.9 ms |          21.9 ms |     532 ms |
|      50 |             106.3 MiB |       24.9 ms |          43.2 ms |     561 ms |
|      35 |             104.1 MiB |       27.7 ms |          37.7 ms |     562 ms |
|      25 |             102.9 MiB |       26.8 ms |          50.4 ms |     733 ms |

These are medians across five direct server launches per setting. After the initial hover, each launch sent 12 changes 90 ms apart with three completions, two signature requests and one more hover. The 35 runs were a separate follow-up. Some direct measurements overlapped an isolated app benchmark. First completion times varied widely, including 16–45 ms at 50 and 22–55 ms at 25. CPU figures are cumulative across cores and include startup.

A separate check of the six-process app 8.5 seconds after the 80-edit TypeScript test measured 290.9 MiB at 100, 266.9 MiB at 50, 261.2 MiB at 35 and 253.2 MiB at 25. These totals are one launch each. They use the same optimized code with different server settings. The GPU alone used about 264 MiB shortly after editing and 35 MiB after settling, so timing matters when comparing whole-app samples.

### Direct server comparison

|    GOGC | GOMAXPROCS | GOMEMLIMIT | Server after edits | First hover |  Median |      p95 | Server CPU |
| ------: | ---------: | ---------: | -----------------: | ----------: | ------: | -------: | ---------: |
| default |          - |          - |          155.4 MiB |     21.6 ms | 1.07 ms |  1.48 ms |     719 ms |
|      50 |          - |          - |          129.8 MiB |     25.3 ms | 1.01 ms |  2.88 ms |     909 ms |
|      35 |          - |          - |          122.8 MiB |     26.5 ms | 0.95 ms |  2.71 ms |     990 ms |
|      25 |          - |          - |          115.2 MiB |     27.1 ms | 1.01 ms |  3.10 ms |    1228 ms |
|      20 |          - |          - |          111.1 MiB |     28.9 ms | 1.00 ms |  3.11 ms |    1420 ms |
|      15 |          - |          - |          109.3 MiB |     30.5 ms | 1.02 ms |  3.15 ms |    1735 ms |
|      10 |          - |          - |          105.1 MiB |     34.4 ms | 1.11 ms |  3.25 ms |    2276 ms |
|      50 |          4 |          - |          128.3 MiB |     23.7 ms | 1.00 ms |  1.88 ms |     724 ms |
|      25 |          4 |          - |          115.0 MiB |     30.3 ms | 0.92 ms |  1.83 ms |     871 ms |
|      25 |          2 |          - |          115.1 MiB |     35.7 ms | 0.91 ms |  4.30 ms |     834 ms |
|      50 |          - |    128 MiB |          121.9 MiB |     24.8 ms | 0.97 ms |  2.75 ms |     982 ms |
|      50 |          - |    112 MiB |          109.6 MiB |     24.7 ms | 1.03 ms |  3.27 ms |    1541 ms |
|      50 |          - |     96 MiB |          101.4 MiB |     25.0 ms | 5.73 ms | 11.24 ms |   10520 ms |
|      25 |          1 |     48 MiB |           97.4 MiB |     67.2 ms | 8.46 ms | 44.83 ms |    1741 ms |

Each row covers four launches in shuffled order with a standalone two-line scratchpad. Each launch included 160 changes with hover and member completion, signature help every fourth edit and a 20 ms pause every ten edits. Dashes mean the runtime default. The first hover includes initialization. Median and p95 cover the 640 edit cycles per row, including the first completion. CPU time is the median total user and system time per server process across all cores. This deliberately busy test exaggerates the cost of frequent requests.
