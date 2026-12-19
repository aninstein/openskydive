<p align="center">
  <a href="http://www.lichangan.com/"><img src="brand/light.svg" width="128" height="128" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="http://www.lichangan.com/">Website</a> · <a href="http://www.lichangan.com/docs.en.html">Product docs</a> · <a href="#get-started">Get started</a> · <a href="#navigation-benchmark">Benchmark</a> · <a href="docs/demos.en.md">Demos</a> · <a href="docs/cli.en.md">CLI &amp; MCP</a> · <a href="https://github.com/aninstein/openskydive-desktop/blob/main/docs/README.en.md">Desktop app</a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">简体中文</a>
</p>

OpenSkydive is an open-source, real-time voice assistant for macOS. It helps you search, click, type and verify results across desktop apps. Connect it to Codex, Claude Code or another AI agent through CLI/MCP, or use the standalone desktop app.

## LiveClick · 15 mouse challenges

**819 out of 820 points in this run.** Across eight click rounds, all 40 targets were hit three times with no misses. All four drag rounds and three timed holds scored full points. The only deduction was for releasing a slider at 44.1% instead of 44%.

[![Clicking Chinese character targets, dragging a watermelon along an S-shaped track and holding a ring for one second](docs/media/liveclick.gif)](docs/media/liveclick.mp4)

[**Full recording · 1:17**](docs/media/liveclick.mp4) · [Scorecard](docs/media/liveclick-result.png) · [Drag and hold details](docs/media/liveclick-gestures.png) · [Challenge rules (Chinese)](examples/LiveClick/README.md)

The local Qwen3-VL 4B model chose the strategy. A test-only controller located targets, tracks and rings in screenshots and executed macOS mouse events. This controller is not included in the released app. The preview shows seconds 6–14 of the same run.

## Navigation benchmark

A request like “Show the remaining charge” gives OpenSkydive a goal without naming the destination page. It selects a saved procedure and verifies the result after clicking. **It correctly reused a procedure for 113 of 140 requests in Chinese and English.** It made no click on the other 27 and no false selection across 72 separate requests that called for abstention.

![Correct reuse and median review time by scenario. Everyday tasks 90%, office tasks 80%, spoken requests 80%, map navigation 65%.](docs/benchmarks/navigation.en.svg)

This regression test ran Qwen3-VL 4B locally with simulated controls and page transitions. The medians include retrieval, model review and simulated feedback after warm-up. First review took about 0.97 seconds. Timings exclude speech recognition and desktop actions.

[**Full HTML report**](docs/benchmarks/report.html) (select **Download raw file** on GitHub and open it in a browser) · [Data CSV](docs/benchmarks/navigation.csv) · [Benchmark script](scripts/bench-recall.mjs)

## From cloning Erupt to saving an admin form

The local Qwen3-VL 4B model cloned Erupt in Terminal, started a build in IntelliJ IDEA and waited for Maven to package 48 modules before deploying a container. It opened the container in Docker Desktop to confirm its status was `Running`, then registered an account and signed in to Erupt. Under **System Management → Data Dictionary**, it added a shipping method, saved it and refreshed the list to verify the result.

[![Entering a code, name and note for a shipping method in Erupt, then saving and refreshing the list](docs/media/erupt.gif)](docs/media/erupt.mp4)

**[Full recording · 2:40](docs/media/erupt.mp4)** · [Sign in and verify after a restart · 0:17](docs/media/erupt-recheck.mp4) · [Timeline and test conditions (Chinese)](docs/benchmarks.md#录屏与核验)

Skip to 1:47 for Docker Desktop, 1:58 for registration or 2:17 for the admin form. The video combines macOS window recordings. The model chose actions from a limited set of evaluation tools. Registration used a local extension; sign-in and the data dictionary used Erupt's native interface.

## Browser tasks

> Open Google in Chrome, search for SwiftUI and open the first result. Explain each step as you go.

![The assistant points to the search box, relocates the button after suggestions appear, and highlights and opens Apple's developer documentation](docs/media/browser.gif)

**[Download the 32-second recording at original speed](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4)** · The preview shows the first task at twice the recorded speed. The full video also includes a second task finding Python documentation. Both tasks use the local executor to operate Chrome.

## Result cards in the floating window

The host agent can read a local log by task ID, verify its sources and use `openskydive report` to display text, tables or charts above the input field. Collapse the card to keep typing. [Try the form and result cards (Chinese)](docs/agent-workflows.md).

<img src="docs/media/result-panel.png" width="238" alt="A chart above the input field in the floating window">

[Evaluation tasks and recording scope (Chinese)](docs/benchmarks.md)

## What can it do?

- **Show you where to act.** Say “Point an arrow at the search box, but don't click.” The pointer moves near the target, and you handle the click and input.
- **Operate app windows for you.** Ask it to switch to a practice window and select the button matching each word. It reads the screen each round, clicks the matching button and checks the completion message.
- **Follow project rules.** For an order review, your host agent can read the project's skills and pass the ticket ID and constraints to OpenSkydive. If records share a name, the agent can ask you to choose through the floating window.

| Complete three rounds of word matching across apps | Adjust settings and watch a drawing change |
| --- | --- |
| ![Three rounds of LiveWord matching and a completion receipt](docs/media/visual-practice.gif) | ![A local vision model selects nine petals, a celadon palette and a light trail](docs/media/orbit.gif) |
| [13-second recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) | [22-second Orbit Lab recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4) |

When connected through CLI or MCP, your agent manages conversations and skills. OpenSkydive stores and reuses verified navigation procedures locally. Follow progress in the [floating window (Chinese)](docs/window-states.md), and pause or take over at any time. For conversations, session switching and reusable skills in a standalone Mac app, use [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop/blob/main/docs/README.en.md). [Learn about real-time voice collaboration (Chinese)](docs/realtime.md#实时协作).

## Get started

You need an Apple Silicon Mac, macOS 14 or later, Xcode Command Line Tools, Node.js 22.19+ and npm.

**1. Install the CLI from source**

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm install -g "./$(npm pack --ignore-scripts --silent)"
```

**2. Connect your agent from the root of your target project**

```sh
openskydive install --codex
openskydive doctor
```

For other agents, replace `--codex` with `--claude`, `--opencode` or `--dsh`. Installation writes the project's MCP configuration and [skill instructions (Chinese)](skills/openskydive/SKILL.md). On first use, it downloads Qwen3-VL 4B and the runtime, requiring several GB of disk space. Add `--dry-run` to preview the changes. [Host setup guide](docs/cli.en.md).

**3. Try pointing out a search box**

Run `openskydive settings` to check Screen Recording and Accessibility permissions. Reopen your project session, prepare a webpage with a search box and send this request:

> Use OpenSkydive locally to find the search box on the current webpage and point an arrow at it. Don't click or type. If there are multiple search boxes, ask me first.

## Models and privacy

- Run `openskydive config` to open recommended models and online API settings. Use `openskydive store` to browse local vision model variants from Ollama. [Model demos](docs/demos.en.md) · [CLI and model configuration](docs/cli.en.md).
- CLI and MCP write task summaries to `~/.openskydive/logs/` by default. These can contain private text. Set `OPENSKYDIVE_NO_LOG=1` before launching the process to disable new logs.
- Local mode analyzes the screen on your Mac. With your consent, step-by-step collaboration can share controls on the main screen and recognized text with the host agent. Hide sensitive windows before starting, and take over for sign-ins, payments, sending messages or deleting data.

[Architecture (Chinese)](docs/agent-architecture.md) · [DSH compatibility](docs/compat.en.md) · [Legacy personal assistant (Chinese)](docs/personal.md) · [Third-party notices](NOTICE.md) · [GPL v3](LICENSE)
