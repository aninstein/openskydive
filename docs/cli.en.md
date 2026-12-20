# Connect a Mac to your agent

[简体中文](cli.md) · [Get started](README.en.md#get-started) · [Connect an agent](#connect-an-agent) · [Models](#recommended-models-and-the-ollama-store)

CLI and MCP share a native worker and local vision models. The host agent manages the conversation, chooses skills, designs strategies and checks outcomes. No standalone desktop app is required.

[Durable tasks, schedules and events (source build, Chinese)](tasks.md)

Use `openskydive config board` to adjust opacity, `openskydive board explain "在屏幕上讲解最长递增子序列"` for a narrated example, and `openskydive board save` for a local screenshot. The MCP tool is `openskydive_board`. See [animated desktop drawing](screen-ink.md).

## Installation and windows

Requires an Apple Silicon Mac with macOS 14 or later. The native executor, audio and embedding helpers come prebuilt. No source checkout or Xcode required. [Installation commands by host](plugins.md)

The Homebrew package includes Node.js.

```sh
brew install aninstein/tap/openskydive
```

Alternatively, install the GitHub release with npm and Node.js 22.19+.

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.1.0/openskydive-1.1.0.tgz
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
- Explicit local commands from the floating window start directly unless review is enabled. External requests and online screen sharing still require confirmation.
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
- **Step-by-step mode** uses `start`. After confirmation in the floating window, the host can receive controls and recognized text from the main display. Default to `guide` and use `control` only when asked. Send one named action and the latest `frame` to each `act`. Use `watch` to wait for a specific result and `ask` for missing, non-sensitive details. Run `observe` after replies or corrections and `stop` on success, failure or cancellation.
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

**Learning.** The indigo panel shows what the model is analyzing. While learning, clicks go through to the page and are also shared as examples. Use the microphone button for on-device teaching, or speak in an active voice session. The planner rechecks the latest screen after a demonstration and discards superseded plans. Only the last eight examples are kept for this task. No voice transcript or teaching coordinates are written to long-term memory. This phase also runs for initial local visual control planning after a memory miss and in real-time voice planning. Instant actions and verified reuse skip it. During game execution manual input stops automation.

`listen` streams one JSON event per onset for 1–60 seconds. Events include relative time in milliseconds, peak RMS, frequency in Hz, MIDI note and periodicity confidence. A transient can have a null pitch. The detector uses a 60 ms window and works best with isolated single notes. Chords, continuous melodies and mixed sources can give ambiguous results.

For a game you are authorized to control, set `GAME_URL` to the URL and replace 100 with the target score. The model reads visible rules and chooses a visual controller, a pitch-to-key mapping or a tap on a fixed target for each sound. It checks the visible layout before input. Five and a half seconds of silence after the last accepted cue ends listening. Press Esc to interrupt. The optional `--evidence` flag saves screenshots locally. Video recording is separate.

MCP accepts `{"op":"listen","audio":true,"seconds":10}` for a bounded event list or `{"op":"play","url":"https://example.org/","score":100,"mode":"control","audio":true}` for one round. Replace the example address. Omit `audio` for visual-only play.

## Native motion control

[Flappy Bird](http://www.lichangan.com/demos.html#motion-native) · Tap to fly up and pause to let the bird drop. OpenSkydive cleared 14 pairs of pipes in a row for 14 points.

<details>
<summary>Command usage and options</summary>

Grant screen recording and accessibility access on the Mac. `openskydive motion` opens a temporary Chrome profile on the main display and controls the system pointer. Use it only on pages you are authorized to control. Esc, manual clicks, scrolling, a focus change or Ctrl+C interrupt control. With `--arm`, press Enter once to start after loading and again to dismiss the result.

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

## Automatic local memory

Use `local` with a stable source, authorized mode and the request in plain language. Omit `until` unless you know the exact new label. Local visual steps in CLI workflows share this behavior. Native start/act/watch sessions learn on explicit stop. Start alone never replays actions. Only verified, single-app navigation using unique controls is promoted. Disable automatic memory with `"memory":false` at start or `OPENSKYDIVE_NO_MEMORY=1`. Keep private names and data out of goals, receipts and labels. Unspecialized text can persist verbatim.

Working memory tracks the current observation and up to 12 steps. The latest 1,000 episodes contain outcome metadata. SQLite stores verified procedures and indexes goals, controls and receipts. The local model can recognize paraphrases and reuse a saved procedure with its original checks. Paraphrases verified against a supplied receipt are cached by fingerprint. A failed replay suspends that strategy. The calling agent receives a handoff and must check progress before planning remaining work. Never retry uncertain input. Use `openskydive memory` or MCP `op=memory` for statistics. See [memory behavior and boundaries](cli.md#日常任务如何积累经验).

### Retrieval and confidence

A `high` result used an exact template or a verified alias bound to the same controls. A `medium` result required local intent review. With an explicit receipt the model chooses among up to three matching options. Without it, the model chooses from up to 16 destinations and independently checks the function of the selected control or path. Each decision uses one token and requires token scores from the local runtime. Only a successful replay with an independently supplied `until` promotes a new alias. A `low` result requires the host to check progress and replan. The levels describe the available evidence. They have no calibrated probability attached. A new task with no applicable procedure follows the normal task path.

Each process caches up to 128 entries and checks SQLite for changes from other connections. FTS5 indexes Chinese bigrams and English stems. On a miss, sqlite-vec ranks stored templates by cosine distance in the same app, source and model version. Rank fusion combines the candidate lists. The macOS NaturalLanguage helper uses local sentence and word vectors separately for Chinese and English. It starts on demand and exits after 15 idle seconds. Text search remains available without vectors. Run `npm run build:embed` to build the helper alone.

Use `openskydive memory` to inspect retrieval status. A query can backfill up to 16 embeddings. Use `openskydive memory --index` or MCP `{"op":"memory","index":true}` while idle to populate the rest. Forgetting a plan also removes its text and vector entries. Frame and pointer loops perform no memory queries.

Run `node scripts/bench-memory.mjs` for timings on 1,000 synthetic plans. Run `node scripts/bench-recall.mjs` for candidate ranking, append `--model` for local review or `--receipts` to supply exact expected outcomes. Choose `--holdout` for office tasks, `--spoken` for conversational requests or `--varied` for different control and destination labels. Controls and UI transitions are simulated.

## Reusable strategies and local video

Call `openskydive strategy JSON` or MCP `op=strategy` with the current goal and stable source. Default is preview. Only use `mode=control` with explicit user authorization. On `needs-host-plan` the calling agent supplies a strategy with the same goal template, foreground bundle ID, initial anchor label and up to 12 ordered steps. Each uses a controller (click, scrollUp, scrollDown or vision), target and a newly visible exact label in until. Vision selects one current control locally. See [the example](cli.md#宿主设计策略与本地复用).

Fully verified templates persist in `~/.openskydive/strategies/`. Keep sensitive data out of all literals. Use one quoted `"{value}"` slot in the template and `{value}` in the corresponding labels. Reuse the same source and change the quoted value on later calls. Stop and inspect after any partial result. Pass only `forget` with the returned strategy ID to remove it.

Local and strategy vision can receive up to two recent thumbnails from the same active window before the current image. Only the current observation authorizes input. The native helper samples changed frames for this local adapter. No stream frames are returned to the host. Pass `"video":false` for single-image models.
