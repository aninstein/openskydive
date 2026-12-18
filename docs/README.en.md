# OpenSkydive

Give Codex, Claude Code, OpenCode or DSH a set of macOS desktop tools over the CLI or MCP. Your agent supplies task context and project skills. OpenSkydive locates controls, guides or performs actions and returns observations. Use the floating window to pause or take over.

For a standalone app with conversations, memory and skills, see [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop).

[![OpenSkydive model browser, GitHub refresh and general settings](media/catalog-tour.gif)](media/catalog-tour.mp4)

[Watch the recording](media/catalog-tour.mp4) · [中文](../README.md) · [CLI and MCP guide](cli.md)

## Build and install

Use an Apple Silicon Mac with macOS 14 or later, Xcode Command Line Tools, Node.js 22.19+ and npm.

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm pack --ignore-scripts
npm install -g ./openskydive-1.0.1.tgz
openskydive install
openskydive config
```

Only Qwen3-VL 4B is downloaded by default. Run `openskydive settings` for the floating window, screen edge lighting and permissions. In your target project, run `openskydive install --codex` or substitute `--claude`, `--opencode` or `--dsh`. Preview the changes with `--dry-run`.

Run `openskydive models config` to find the editable [recommended list](../src/model-catalog.json). Manual refresh downloads the main branch file and backs up the previous copy. Private repositories require a signed-in GitHub CLI with read access. Offline use keeps the local list. Run `openskydive store` to browse [Ollama local vision models](https://ollama.com/search?c=local&c=vision). The store filters individual tags for image input and excludes cloud versions. The seven benchmark weight downloads require separate inference adapters.

## Optional DSH compatibility mode

An open-source alternative to ChatGPT Skydive for macOS. OpenSkydive connects DeepSeek Harness to a floating desktop assistant, a local vision model and a realtime coding playground.

[Watch the original screen recording](media/openskydive.mp4) · [中文](../README.md) · [Source comparison](comparison.md)

[![A local model selects nine petals, celadon and a ribbon effect in Orbit Lab.](media/orbit.gif)](media/openskydive.mp4)

The GIF plays at twice the recorded speed. The video shows the actual queue and Qwen3-VL selecting controls from the example window. Each click changes parameters in JavaScriptCore. The example confines input to its own window. Desktop control uses the system pointer and keyboard.

## Run the compatibility panel locally

Use macOS 14+, Node.js 22.19+ and Xcode Command Line Tools. The demo and recorder require macOS 15+. Apple silicon and Node 24 are recommended.

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm run setup:local
npm run assistant
```

The first model download is about 3.5 GB. Run `npm run demo` to reproduce the example. Run `npm run pack:compat` to build the plugin archive, install it in the DSH plugin manager, then restart DSH and type `/sky` or click the canopy in the composer. The current desktop UI is in Chinese.

Tap the waveform labeled 语音 for a single Mandarin command such as “标出保存按钮”. On-device recognition uses [Freefall](../native/Freefall/OnDeviceSpeech.swift). Desktop and local Web share the embedded React panel. The canopy uses the [dsh-pet state machine](../src/pet) to signal activity. To show the optional movable companion in the standalone app, click 显示浮窗. Use the arrow beside the logo for progress details. Input and permission requests expand automatically. Click the logo to return to chat. Desktop, Web and standalone queues have separate histories.

Switch between Qwen3-VL 2B, 4B and 8B or choose 配置在线 API for DeepSeek, GLM, Gemini, Grok, OpenAI or a compatible HTTPS endpoint. Each profile is saved to the macOS Keychain. Online tasks send instructions, controls, OCR and action context to the selected service. Full-screen image upload is opt-in. Check the destination before clicking Start. The standalone assistant starts in local mode.

The canopy defaults to DSH 协同. It submits your request to the selected conversation and reuses its tools, skills and model. The default option requires no local model. For a one-time visual subtask, choose 本机只读提取 (read only) or 本机允许操作 (control). If DSH calls `assist`, the tool returns an unverified extraction or a receipt to that turn. Screenshots stay local. For manual review before sharing, use 纯本地 instead. WeChat follows the same desktop modes as other apps. A simple launch request in control mode verifies foreground activation locally. Online visual tasks may expose visible messages to the selected provider.

The board groups desktop tasks by status. Open a card to inspect the timed steps and related retries. New tasks run in submission order with a limit of 24 steps or 15 minutes each. A missing confirmation or an interruption holds the queue for review.

Hide sensitive content before starting. Standard desktop mode reads the main display. The local planner keeps screen observations on the machine. The task manager stores prompts and progress locally. DSH planning can send visible text and opt-in screenshots to your configured provider. Dictation may use a network service. Use Pause to take control and Play to resume. Mouse and keyboard activity no longer pauses the agent. The red square stops the task. The pulsing red circle stops microphone input only. Completed operations are not rolled back.

This independent project does not include OpenAI models or claim matching speed. See [notices](../NOTICE.md) and [license](../LICENSE).
