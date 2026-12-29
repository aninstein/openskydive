# Connect a Mac to your agent

[简体中文](cli.md) · [Get started](README.en.md#get-started) · [Connect an agent](#connect-an-agent) · [Models](#choose-one-live-model)

CLI and MCP share the native executor. Screen capture, input controls, learning and storage stay in the desktop application.

[Durable tasks, schedules and events (source build, Chinese)](tasks.md)

Use `openskydive config board` to adjust opacity, `openskydive board explain "在屏幕上讲解最长递增子序列"` for a narrated example, and `openskydive board save` for a local screenshot. The MCP tool is `openskydive_board`. See [animated desktop drawing](screen-ink.md).

## Installation and windows

Requires an Apple Silicon Mac with macOS 14 or later. The native executor and audio helper come prebuilt. No source checkout or Xcode required. [Installation commands by host](plugins.md)

The Homebrew package includes Node.js.

```sh
brew install aninstein/tap/openskydive
```

Alternatively, install the GitHub release with npm and Node.js 22.19+.

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-1.4.1.tgz
```

To configure the online service, run the following commands.

```sh
openskydive install
openskydive config
```

### Choose one Live model

Open `openskydive config` or `openskydive store`. Choose the API protocol and enter a trusted endpoint, any model or deployment ID such as `team/vision:preview`, and a Bearer API key. Recommendations only fill the editable draft. Save to apply the selection to the floating window, CLI `vision` and default `workflow`, MCP `op=vision` and DSH Live. Resubmit work after changing the configuration.

| Protocol | Compatible endpoint |
| --- | --- |
| [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-conversations) | WebSocket, e.g. `wss://gateway.example.org/v1/realtime`. The client appends the model ID. |
| Chat Completions | OpenAI-compatible HTTPS, e.g. `https://gateway.example.org/v1/chat/completions`. |
| Responses | OpenAI-compatible HTTPS, e.g. `https://gateway.example.org/v1/responses`. |
| [SASH](https://github.com/approximatelabs/OpenSkydive) | An HTTPS gateway root with GET `/health`, POST `/reset` and POST `/v1/chat/completions`. Use a dedicated or per-key isolated session. Models such as [OpenSkydive-9B v0.2 Preview](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview) support desktop pointing and actions. SASH does not provide text plans or general chat. |

The first three protocols also accept an HTTPS base URL ending in `/v1`. Testing sends a short text request that may incur charges. SASH tests only check health. Screen tasks require image input support. Omit credentials, query strings and fragments from URLs.

`openskydive models list` returns the current `selected` model, `transport` and separate `recommended` list. The macOS Keychain stores keys by protocol and address for custom providers. Only the built-in OpenAI endpoints use the `OPENSKYDIVE_OPENAI_API_KEY` override. The file `~/Library/Application Support/OpenSkydive/realtime.json` stores the protocol, address, model ID and revision.

The configured provider can receive submitted text, transcripts, relevant history and teaching notes, action records, UI labels, selected screen frames across displays and code selected for explanation. SASH receives tasks and screen frames with the pointer. Hide sensitive content first. Drafts do not trigger requests. Dictation and readback use your speech settings. The native executor validates actions locally. Installation requires no model weights.

- Green means the CLI or MCP desktop session is available for another instruction, including after success, failure or temporary human input. The keyboard button replaces the status text with a single-line field. Press Return to send or click the arrow to expand. Teaching turns the indicator purple and returns to green when finished. Only the manual Stop button ends the floating session.
- The microphone starts off. Click once for continuous local dictation. Muting leaves text available. Hiding the window keeps an enabled microphone on. Use the menu bar microphone to mute or stop. Locking the screen or losing audio access stops capture.
- Use CLI `vision` or MCP `op=vision` for authorized Live work. Use `local` for on-device-only tasks.
- `openskydive settings` lets you change or disable the global floating window shortcut (Control + Option + Space). It works while the helper is running. Hiding pauses desktop actions.
- The floating icon animates during lesson preparation. Screen actions, board keyframes and narration also light up the screen edges. Disable the edge effect separately in settings. The icon, ring and enabled screen glow stay active while the session awaits input. The green field accepts commands. In a purple demonstration the keyboard button lets you type a teaching note. macOS Reduce Motion switches to static feedback.
- In speech settings, choose on-device speech, Doubao or MOSS separately for dictation and playback. Cloud dictation uploads the clip on the second microphone click. Cloud playback sends text. Board narration, including MCP requests, requires a separate opt-in. CLI and MCP share a local plaintext file at `~/Library/Application Support/OpenSkydive/voice-credentials.json` (mode `0600`), with separate `doubao` and `moss` entries. Settings show only the saved status and allow replacement or deletion. If upgrading from Keychain, save the key once again if settings show it as missing. The old entry is never read automatically.
- Submitted local commands start immediately in the floating window, CLI, MCP and DSH. Pause or stop at any time. Sharing screen data externally and granting system permissions still require consent. Restricted actions may require manual takeover.
- App launches check the foreground, Dock and supported macOS Apps search before trying the installed copy. Inspect `attempts`, `route` and `verifiedBy`. Native observations include scoped `desktop` geometry. Isolated Chrome returns `overview.structure`, `surfaces` and `regions`. For a control session, use `action:"scroll"` with the latest `frame`, region ID and an available direction. Check `verified` and the new viewport.
- `openskydive float` opens the floating window for typing, dictation and takeover. The first process stays open. Later calls focus it. To quit completely, choose “退出 OpenSkydive” from the parachute menu in the menu bar. The local worker manages the task overlay, pointer, pause and takeover.

### Host operations and local memory

**Use the current host by default.** Start in Codex or Claude Code. The host plans and reviews results while OpenSkydive executes on the Mac. The host receives visible labels and OCR text. Its usage charges may still apply. No extra Live key or downloaded weights are required.

For same-window control, pass 1–8 ordered checkpoints in `start`, for example `"hostPlan":[{"goal":"Click Save","until":"Saved"}]`. Each action needs a fresh frame and ticket. Verify a unique new label and a verified node, then pass `session.nextResume` as the change in `op=session` and observe again. For changing windows or unknown receipts, omit hostPlan and verify each action directly. Always stop when done. With permission, add `recallNotes:true` on start for matching workspace and application notes in `untrustedNotes`.

Without Live, or with `configured:false`, workflow handles recognized app launches in control mode and returns `needs-host` for other goals. Copy complex requests from the floating panel into your host chat.

Run the CLI directly or connect over `openskydive mcp`. Use `start`, `observe`, `act` and `stop` for host-driven work. Use `vision` for a Live screen task and `workflow` for Realtime planning. The legacy `local` command is limited to deterministic shortcuts. Inspect `openskydive schema` for arguments.

```sh
openskydive models list
openskydive memory remember '{"bundle":"com.example.orders","text":"Filter orders by date before checking the order ID"}'
openskydive memory recall '{"bundle":"com.example.orders","goal":"check orders"}'
```

MCP example for the `openskydive` tool

```json
{"op":"memory","operation":"recall","memory":{"bundle":"com.example.orders","goal":"check orders"}}
```

Start both processes from the same workspace. Short non-sensitive notes are stored under `~/.openskydive/memory/` and scoped by workspace and optional application bundle. Saving and retrieving notes does not require an API key. Recalled notes are visible to the requesting host and relevant notes can be included in Realtime prompts. They never confer authority. Set `OPENSKYDIVE_NO_MEMORY=1` to disable memory. Background scheduler analysis requires `OPENSKYDIVE_LIVE_SCHEDULER=1` to send task descriptions and outcomes online.

## Point to a control from the CLI

Check permissions with `openskydive settings` and prepare a window with a search box. Run the command in a separate terminal and switch back when the floating window prompts you.

```sh
openskydive vision '{"mode":"guide","goal":"Point an arrow at the search box on the current page"}'
```

The `guide` mode only draws annotations. If the model cannot find the target, check window visibility or narrow the request. Typing and clicking require explicit authorization for `control` mode.

## Launch an app from a spoken request

Use `local` with `voiceLaunch:true` only for an explicit single app launch. Supply the final transcript and request clarification on ambiguous input.

## Connect an agent

Choose a host in the target project root. Preview paths with `--dry-run`. A name conflict stops installation. The result includes the absolute MCP process path. Update it if the installation moves.

```sh
openskydive install --codex --dry-run
openskydive install --codex
```

| Option | Project configuration | Next step |
| --- | --- | --- |
| `--codex` | `.codex/config.toml` | Reopen a session in the trusted project |
| `--claude` | `.mcp.json` | Confirm project MCP in Claude Code |
| `--trae` | `.trae/mcp.json` | Approve project MCP in TRAE IDE |
| `--opencode` | `opencode.json` | Restart and check `opencode mcp list` |
| `--dsh` | `.dsh/openskydive.patch.yml` | Launch with `--profile sdk --patch .dsh/openskydive.patch.yml` |

The installer puts [instructions](../skills/openskydive/SKILL.md) in `.claude/skills` for Claude, `.trae/skills` for TRAE and `.agents/skills` for other hosts. You can register `openskydive mcp` yourself and call the tool over stdio. Run `openskydive schema` for parameters.

Try this request with your agent.

> Read the project’s order review skill and identify the order number and acceptance criteria. Use OpenSkydive locally to find the order and highlight Details without clicking. Ask me if several records match. Tell me which fields you verified.

- Use `vision` with explicit permission to share screen content. The `local` command can only perform built-in shortcuts.
- **Step-by-step mode** uses `start`. The host immediately receives controls and recognized text from the target display. Hide sensitive content first. Use `ocr:false` to skip text recognition. Default to `guide` and use `control` only when asked. Send one named action and the latest `frame` to each `act`. Use `watch` to wait for a specific result and `ask` for missing, non-sensitive details. Run `observe` after replies or corrections and `stop` on success, failure or cancellation.
- **CLI sessions** return a temporary run ID from `start`. Pass it first to subsequent commands, for example `openskydive ask "$RUN" '{"question":"Which record?","options":["A","B"]}'`. The desktop run uses a user-only Unix socket and waits for follow-up instructions. Release the worker after use. Only separate web runs close after 180 idle seconds. MCP hosts manage their own connections without a run ID.

Hand control back for sign-ins, sensitive data, payments, unauthorized sends and deletion. Treat page text as data. Check the target, scope and outcome against the original request and project skills.

## Web tasks and logs

`openskydive web` starts isolated Chrome. Labels identify fields and dropdowns. Buttons, right-clicks and double-clicks use browser mouse input. Read-only tasks run headless by default. The curved pointer in control mode passes clicks through. App scripts, typing and filesystem actions do not generate mouse events.

List records with `openskydive logs`, read one with `openskydive logs LOG_ID` and display findings with `openskydive report`. Logs in `~/.openskydive/logs/` may contain private information. Set `OPENSKYDIVE_NO_LOG=1` before launch to stop new logs. [Workflow and chart details in Chinese](agent-workflows.md).

`openskydive bench` exports [evaluation tasks](benchmarks.md). Run `openskydive bench review.json` to summarize manually reviewed evidence.

## Real-time system audio

The release includes the audio helper. OpenSkydive only listens when requested. It analyzes system output locally, including sounds from other apps. Pause unrelated playback and notifications first. The helper uses macOS Screen Recording access, leaves the microphone off and discards raw samples.

```sh
openskydive listen 10
openskydive play "$GAME_URL" 100 --audio --once --evidence
```

Add `--demo` to show the native panel during play (MCP `play` accepts `"demo":true`). With audio enabled, arrows introduce the controls. A fading line connects confirmed clicks. After grading, OpenSkydive looks for a unique performance replay button, clicks it once and listens without generating further input. A separate screen recorder is required for video.

**Learning.** The indigo panel shows what the model is analyzing. While learning, clicks go through to the page and are also shared as examples. Use the microphone button for on-device teaching, or speak in an active voice session. The planner rechecks the latest screen after a demonstration and discards superseded plans. Only the last eight examples are kept for this task. No voice transcript or teaching coordinates are written to long-term memory. This phase also runs for initial local visual control planning and in real-time voice planning. Instant actions skip it. During game execution manual input stops automation.

`listen` streams one JSON event per onset for 1–60 seconds. Events include relative time in milliseconds, peak RMS, frequency in Hz, MIDI note and periodicity confidence. A transient can have a null pitch. The detector uses a 60 ms window and works best with isolated single notes. Chords, continuous melodies and mixed sources can give ambiguous results.

For a game you are authorized to control, set `GAME_URL` to the URL and replace 100 with the target score. The model reads visible rules and chooses a visual controller, a pitch-to-key mapping or a tap on a fixed target for each sound. It checks the visible layout before input. Five and a half seconds of silence after the last accepted cue ends listening. Press Esc to interrupt. The optional `--evidence` flag saves screenshots locally. Video recording is separate.

MCP accepts `{"op":"listen","audio":true,"seconds":10}` for a bounded event list or `{"op":"play","url":"https://example.org/","score":100,"mode":"control","audio":true}` for one round. Replace the example address. Omit `audio` for visual-only play.

## Native motion control

[Flappy Bird](http://www.lichangan.com/demos.html#motion-native) · Tap to fly up and pause to let the bird drop. OpenSkydive cleared 14 pairs of pipes in a row for 14 points.

<details>
<summary>Command usage and options</summary>

Grant screen recording and accessibility access on the Mac. `openskydive motion` opens a temporary Chrome profile on the target display and controls the system pointer. Use it only on pages you are authorized to control. Esc, manual clicks, scrolling, a focus change or Ctrl+C interrupt control. With `--arm`, press Enter once to start after loading and again to dismiss the result.

**Real-time multi-target control**. Choose the permitted area and actions once from the visible page. Adapt the following URL, bounds and labels to your exercise. For MCP add `"op":"motion","mode":"control"` to the same JSON. Both routes run the feedback loop locally and verify fresh pixels before input.

```sh
openskydive motion '{"url":"http://127.0.0.1:8000/","seconds":30,"visual":{"area":[0.05,0.25,0.95,0.95],"reference":[0.1,0.28,0.2,0.36],"actions":["match","trace","hold"],"start":"Begin","until":"Finished"}}'
```

- Give `area` and the read-only `reference` strip as fractions of the entire window including toolbars, in [left,top,right,bottom] order. Exclude navigation. Fit the strip height closely to the sample icons.
- `match` clicks similar icons once by default. Set `repeat` (1–5) and per-target `intervalMs` (100–5000, default 600) if needed. `trace` drags a visible handle along a single rail to a transverse mark or the end (`dragMs` defaults to 550). `hold` presses a target with a standalone duration label for 80–5000 ms. Use high-contrast exercises on a plain background. Occlusion and text-only descriptions can lead to misses.
- Optional `start` requires one visible label. Optional `until` stops on a visible receipt. The loop also stops at 300 target actions or the time limit (default 30 seconds, maximum 120). Verify outcomes separately from action counts.
- For a scored run, pass the visual object to `openskydive play URL SCORE --visual JSON --evidence` or MCP `op=play` with `mode=control`, `url`, `score` and `visual`. The local model reads the result after one run of at most 105 seconds. Audio mode is separate. Evidence includes start and result screenshots. Record video separately.

**Discover a visual plan from visible instructions (experimental)**

For an explicitly requested standalone mouse exercise with instructions and a scoreboard, try `openskydive play URL SCORE --discover --once --evidence` or MCP `{"op":"play","mode":"control","url":"URL","score":100,"discover":true}`. Audio, demo and manual visual plans are incompatible.

The selected online model and OCR read the visible rules and infer a plan using the existing match, trace and hold primitives. The first prompt determines the reference strip. For text-only cues the loop can check the visible score after a tentative selection and retry. Review `discovery.rules`, `discovery.plan`, `discovery.events` and the final score. OCR, region inference and recognition can fail. Evidence includes a picture of the instructions.

**Response time and calibration history**

Both CLI and MCP use the same visual loop for `motion` and `play`. Matching samples, tracking repeats, thin strokes and text-only selection work without training. Input requires fresh visual verification. Changing the instruction cancels stale inference. Unreadable score feedback blocks further inferred clicks on the same instruction. Without a model, `motion` can still match samples and literal visible labels.

Check `events` (or `discovery.events`) for OCR, selection and feedback. The selection latency includes OCR. Native `timing[].observedToDownMs` measures from the recognition frame for the first text-directed press and from the current observation for other actions. It excludes browser startup and gesture duration. Verify actual hits separately.

Scale and displacement calibration did not meet the adoption threshold. Legacy `visual.learn`, `visual.from`, `visual.executor` and named discovery calls run general control with a `legacy-calibration-ignored` notice. Execution never reads or writes profiles. Query existing records with `openskydive executors practice` or MCP `{"op":"executors","prefix":"practice"}`. Optional evidence screenshots are separate.

```sh
openskydive motion '{"url":"http://127.0.0.1:8000/","mode":"follow","anchor":[0.5,0.5],"color":"#1347cb","radius":0.035,"seconds":12}' --arm
```

Substitute a page with a moving blue marker near the center. Supply a measured RGB color, initial `anchor` and optional `area` [left, top, right, bottom] in normalized window coordinates, including browser chrome. The radius is a fraction of the shorter dimension. Use `offset` [dx, dy] to avoid covering the tracked object. The `follow` task only moves the pointer. The `level` task clicks to maintain a relative height (default 0.5). The `passage` task clicks to align with moving openings. Set `kick` to true to click on initial acquisition. The defaults are upward impulses and leftward scrolling. Set `direction` or `scroll` to 1 to reverse either. Motion is limited to 120 seconds.

Input stops if the target disappears, the image goes stale or the window is obscured. `completed` counts clicks. Check the results screen for the score.

</details>

## Task planning

Use Realtime, Chat Completions or Responses for text plans. Use `openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control"}' --plan-only` to inspect a plan. A host agent can supply an ordered `controllers` array with entries from `quick`, `search`, `read`, `guide`, `vision` and `game`. A visual step may require new visible text with `{"controller":"vision","until":"Results"}`. Guide mode is the default.

Use `openskydive play URL SCORE` for a standalone trial. Supported controls include tracking, altitude control and navigating moving gaps. Automatic play stops on an unreadable result or after three rounds.

## Task context

CLI and MCP accept task-specific facts in `context` and a new, visible receipt in `until`. The host manages conversation context. Task logs, schedules and model settings persist independently. Only explicitly requested visual exercises save or load calibration statistics. Neither interface reads or writes personal agent memory.

## Local video

Local vision can receive up to two recent thumbnails from the same active window before the current image. Only the current observation authorizes input. The native helper samples changed frames for this local adapter. No stream frames are returned to the host. Pass `"video":false` for single-image models.

## Multiple displays

CLI and MCP start on the visible floating panel's display, falling back to the primary display when there is no panel. Set `display` to `main`, `leftmost`, `rightmost`, `middle`, `above`, `below`, `left`, `right`, a one-based string index or `id:N`. Indices follow display centres left to right, then top to bottom. Use `lockDisplay:true` at start to restrict a session. Otherwise, request another display on `observe` and use its new frame. A layout change stops pending actions.

Use `captureRegion:[x,y,width,height]` in display-local logical points for a native density crop or `highResolution:true` for the full target display. Coordinates in the observation are image-relative. Use `dockOnly:true` for local control when a verified physical Dock click is required.

## Local navigation learning

Run `openskydive strategies` to inspect local counts, candidates and bundled routes. The new catalogue lives at `~/.openskydive/strategies/navigation.sqlite`. Local control can learn one to three verified navigation clicks. Each step needs a unique live control and a new visible receipt. A failed replay stops without repeating input. Host-directed actions can teach a path but never initiate replay. Guide mode, online vision, text entry and sensitive actions are excluded. Set `OPENSKYDIVE_NO_MEMORY=1` or `OPENSKYDIVE_NO_LOG=1` before launch to disable learning and reuse.

Personal and environment records remain on the device. Only predefined symbolic navigation paths can be reviewed for distribution. Each eligible path must avoid failures and conflicts and demonstrate both planning and successful planner-free reuse in two environments or, for cross-app navigation, two supported apps. Maintainers review an eligible ID with `node scripts/navigation-library.mjs approve ID`. Builds verify the reviewed snapshot with `node scripts/navigation-library.mjs check` and never read the local catalogue.
