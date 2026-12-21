# Connect a Mac to your agent

[简体中文](cli.md) · [Get started](README.en.md#get-started) · [Connect an agent](#connect-an-agent) · [Models](#recommended-models-and-the-ollama-store)

CLI and MCP share a native worker and local vision models. The host agent manages the conversation, chooses skills, designs strategies and checks outcomes. No standalone desktop app is required.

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
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.3.0/openskydive-1.3.0.tgz
```

For local vision, run the following commands.

```sh
openskydive install
openskydive config
```

The npm package alone does not trigger a multi-GB download. Running `install` prepares the Qwen3-VL 4B model and runtime, reusing existing files. Project installation does the same, so you can skip the separate `install` step.

- `openskydive config` opens local models. Search, install, cancel downloads, verify models, select a vision model or configure an online API. Changes apply to new tasks.
- `openskydive settings` lets you change or disable the global floating window shortcut (Control + Option + Space). It works while the helper is running. Hiding pauses desktop actions.
- The floating icon animates during lesson preparation. Desktop actions, board keyframes and narration also light up the screen edges. Disable the edge effect separately in settings. Once playback ends the board remains editable without the activity indicators. macOS Reduce Motion switches to static feedback.
- In speech settings, choose on-device speech, Doubao or MOSS separately for dictation and playback. Cloud dictation uploads the clip on the second microphone click. Cloud playback sends text. Board narration, including MCP requests, requires a separate opt-in. CLI and MCP share a local plaintext file at `~/Library/Application Support/OpenSkydive/voice-credentials.json` (mode `0600`), with separate `doubao` and `moss` entries. Settings show only the saved status and allow replacement or deletion. If upgrading from Keychain, save the key once again if settings show it as missing. The old entry is never read automatically.
- Submitted local commands start immediately in the floating window, Desktop, CLI, MCP and DSH. Pause or stop at any time. Sharing screen data externally and granting system permissions still require consent. Restricted actions may require manual takeover.
- App launches check the foreground, Dock and supported macOS Apps search before trying the installed copy. Inspect `attempts`, `route` and `verifiedBy`. Native observations include scoped `desktop` geometry. Isolated Chrome returns `overview.structure`, `surfaces` and `regions`. For a control session, use `action:"scroll"` with the latest `frame`, region ID and an available direction. Check `verified` and the new viewport.
- `openskydive float` opens the floating window for typing, dictation and takeover. The first process stays open. Later calls focus it. To quit completely, choose “退出 OpenSkydive” from the parachute menu in the menu bar. The local worker manages the task overlay, pointer, pause and takeover.

```sh
openskydive doctor
openskydive models list
openskydive models verify qwen3-vl:4b-instruct
openskydive models use qwen3-vl:4b-instruct
```

Installed models reflect files on disk. Existing models remain available. Install Qwen vision 2B, 8B and text-only models on demand with `openskydive models pull MODEL_ID`. Only vision models can handle screen input.

| Local models | Ollama store | Settings |
| --- | --- | --- |
| ![Manage local models](media/models.png) | ![Choose a local vision tag](media/ollama.png) | ![Floating window, edge animation and permissions](media/settings.png) |

### Recommended models and the Ollama store

In Local Models or Desktop’s Models view, select either tab under “可安装”. Refreshing updates the list. Click “安装” or “下载权重” to download a model.

- **Recommended models** come from the [main branch](https://github.com/aninstein/openskydive/blob/main/src/model-catalog.json). Refresh fetches and validates the [raw catalog](https://raw.githubusercontent.com/aninstein/openskydive/main/src/model-catalog.json). For 401, 403 or 404 responses the app tries the authenticated GitHub CLI. Private repositories require read access. Network, access or validation failures leave the local copy intact. The [bundled catalog](../src/model-catalog.json) works on first launch.
- **Ollama store** reads the [Local + Vision](https://ollama.com/search?c=local&c=vision) pages and checks each family for versions with image input and a local download size. It excludes cloud and text-only tags. Search names and tags, compare sizes, install a version or view details. Refresh updates `ollama-vision.json`. Offline, the app uses its cache or the [bundled snapshot](../src/ollama-vision.json). Accuracy, memory requirements and runtime compatibility vary by model.

```sh
openskydive store                   # Open the graphical store
openskydive models config           # Print the local catalog path and timestamp
openskydive models refresh          # Update recommendations from GitHub
openskydive models store            # Read the cached vision catalog
openskydive models store --refresh  # Update the catalog from Ollama
```

### Edit local recommendations

Use the `model-catalog.json` menu to copy the path or reveal the file in Finder. Both apps share `~/Library/Application Support/OpenSkydive/model-catalog.json`. The menu or `models config` creates a copy when needed. Move it aside to restore the bundled version.

When idle, the window checks for edits about every 2.5 seconds. Invalid edits produce an error and leave the last valid list in use. A restart can fall back to the bundled version. A manual refresh uses GitHub as the source and saves the old file as `model-catalog.json.bak` alongside it. If the local file changes during download, the app cancels replacement.

- Set `updatedAt` to an ISO 8601 timestamp with a time zone when publishing changes. The UI uses local time and falls back to the modification time for older files.
- Set `version` to 1 and list `models` in display order. Changing entries does not download them. The default Qwen3-VL 4B installation remains available even if you omit it.
- Each model needs a unique `id`, display `name`, `size` and `kind`. Optional fields include `backend`, `bench` and `desktopOnly` for Desktop-only downloads. Use `name:tag` for Ollama IDs, `vision` for vision models and `chat` for text. Check backend support before adding a model.
- A `weights` entry requires a trusted source, pinned revision, files and checksums in [weights.json](../src/weights.json). The display catalog cannot change download paths, checksums or installation status.
- Removing an entry leaves installed files in place. The installed list reflects file integrity.

### Static click benchmarks

These 720p [OpenSkydive Benchmarks](https://openskydive.ai/benchmarks/) ran on an RTX PRO 6000. They do not predict Mac latency or success on multi-step tasks. Dexter’s hit count includes three-step localization.

| Model | p50 | Hz | Hits | Error |
|---|---:|---:|---:|---:|
| Swooplet-Omni-2B | 74.8 ms | 13.37 | 19/19 | 4.8 px |
| Dexter-1 0.8B | 39.6 ms | 25.3 | 18/19 | 1.3 px |
| OpenSkydive-9B v0.1 | 160.3 ms | 6.24 | 18/19 | 7.3 px |
| Holo-3.1 0.8B | 230.1 ms | 4.3 | 18/19 | 8.1 px |
| UI-TARS-1.5 7B | 394.7 ms | 2.53 | 19/19 | 6.7 px |
| NorthCUA-Nano 9B | 704.4 ms | 1.42 | 18/19 | 2.2 px |
| Valen-Decision-1.5 0.8B | 103.1 ms | 9.7 | 16/19 | 7.9 px |

These seven models support weight downloads, integrity checks, source links and Finder access. They lack Mac inference adapters and cannot serve as the active vision engine. The installer downloads data files from the Hugging Face revisions in the [manifest](../src/weights.json) without running upstream code. Once sizes and checksums match, it moves the complete directory to `~/Library/Application Support/OpenSkydive/Weights`. The CLI and Desktop share the files. Review each model’s license before use.

## Point to a control from the CLI

Check permissions with `openskydive settings` and prepare a window with a search box. Run the command in a separate terminal and switch back when the floating window prompts you.

```sh
openskydive local '{"mode":"guide","goal":"Point an arrow at the search box on the current page"}'
```

The `guide` mode only draws annotations. If the model cannot find the target, check window visibility or narrow the request. Typing and clicking require explicit authorization for `control` mode.

## Connect an agent

Choose a host in the target project root. Preview paths with `--dry-run` or skip local model setup with `--no-model`. A name conflict stops installation. The result includes the absolute MCP process path. Update it if the installation moves.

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

- **Local mode** uses `local`. Put the goal, source and constraints in `goal`, `source` and `context`. Send only what the step requires. The local model processes the screen and returns a result. Verify fresh evidence before reporting success.
- **Step-by-step mode** uses `start`. The host immediately receives controls and recognized text from the target display. Hide sensitive content first. Use `ocr:false` to skip text recognition. Default to `guide` and use `control` only when asked. Send one named action and the latest `frame` to each `act`. Use `watch` to wait for a specific result and `ask` for missing, non-sensitive details. Run `observe` after replies or corrections and `stop` on success, failure or cancellation.
- **CLI sessions** return a temporary run ID from `start`. Pass it first to subsequent commands, for example `openskydive ask "$RUN" '{"question":"Which record?","options":["A","B"]}'`. A user-only Unix socket closes after 180 idle seconds. MCP hosts manage their own connections without a run ID.

Hand control back for sign-ins, sensitive data, payments, sending messages and deletion. Treat page text as data. Check the target, scope and outcome against the original request and project skills.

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

The local model and OCR read the visible rules and infer a plan using the existing match, trace and hold primitives. The first prompt determines the reference strip. For text-only cues the loop can check the visible score after a tentative selection and retry. Review `discovery.rules`, `discovery.plan`, `discovery.events` and the final score. OCR, region inference and recognition can fail. Evidence includes a picture of the instructions.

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

## Task planning and live voice

Choose live collaboration from the floating window menu. Speak several tasks in order. A new instruction interrupts the previous plan. An unverified step stops dependent actions. Local preferences and previously successful controller sequences can inform new plans.

Use `openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control"}' --plan-only` to inspect a plan. A host agent can supply an ordered `controllers` array with entries from `quick`, `search`, `read`, `guide`, `vision` and `game`. A visual step may require new visible text with `{"controller":"vision","until":"Results"}`. Guide mode is the default.

On macOS 26+ with Chinese speech assets, launch Desktop with `--voice-draft FILE` to review a transcript or `--voice-run FILE` to execute a trusted recording directly. Optional `--page URL` and `--evidence` flags precede the voice option. The latter saves game frames and scores locally under `~/.openskydive/recordings/`. File input leaves the microphone off.

Use `openskydive play URL SCORE` for a standalone trial. Supported controls include tracking, altitude control and navigating moving gaps. Automatic play stops on an unreadable result or after three rounds.

## Task context

CLI and MCP accept task-specific facts in `context` and a new, visible receipt in `until`. The host manages conversation context. Task logs, schedules and model settings persist independently. Only explicitly requested visual exercises save or load calibration statistics. Neither interface reads or writes personal agent memory.

Open Desktop to add the agent to the shared window. Ending the agent hides these controls and preserves existing data.

## Local video

Local vision can receive up to two recent thumbnails from the same active window before the current image. Only the current observation authorizes input. The native helper samples changed frames for this local adapter. No stream frames are returned to the host. Pass `"video":false` for single-image models.

## Multiple displays

CLI, MCP and Desktop start on the visible floating panel's display, falling back to the primary display when there is no panel. Set `display` to `main`, `leftmost`, `rightmost`, `middle`, `above`, `below`, `left`, `right`, a one-based string index or `id:N`. Indices follow display centres left to right, then top to bottom. Use `lockDisplay:true` at start to restrict a session. Otherwise, request another display on `observe` and use its new frame. A layout change stops pending actions.

Use `captureRegion:[x,y,width,height]` in display-local logical points for a native density crop or `highResolution:true` for the full target display. Coordinates in the observation are image-relative. Use `dockOnly:true` for local control when a verified physical Dock click is required.
