<p align="center">
  <a href="http://www.lichangan.com/"><img src="brand/light.svg" width="128" height="128" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="http://www.lichangan.com/">Website</a> · <a href="http://www.lichangan.com/docs.en.html">Product docs</a> · <a href="#get-started">Get started</a> · <a href="#navigation-benchmark">Benchmark</a> · <a href="docs/demos.en.md">Demos</a> · <a href="docs/cli.en.md">MCP &amp; CLI</a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">简体中文</a>
</p>

**OpenSkydive is an open-source MCP server and command-line tool for macOS.** It can find controls, click, type and check the result across Mac apps.

- **[Set up MCP](#set-up-mcp)** to let Codex, Claude Code or another agent plan tasks and call OpenSkydive tools.
- **[Use the CLI](#use-the-cli)** to run a task from Terminal or a script. Start by pointing to a search box without clicking it.

Both interfaces share local navigation memory. When you rephrase a familiar request, the local model can select a verified procedure and check the result. If reuse fails, OpenSkydive pauses that procedure and returns progress to the caller for replanning.

## Navigation benchmark

<img src="docs/benchmarks/navigation.en.png" width="900" alt="Correct reuse and median review time by scenario. Everyday tasks 90%, office tasks 80%, spoken requests 80%, map navigation 65%.">

A request like “Show the remaining charge” gives OpenSkydive a goal without naming the destination page. It selects a saved procedure and verifies the result after clicking. **It correctly reused a procedure for 113 of 140 requests in Chinese and English.** It made no click on the other 27 and no false selection across 72 separate requests that called for abstention.

This regression test ran Qwen3-VL 4B locally with simulated controls and page transitions. The medians include retrieval, model review and simulated feedback after warm-up. First review took about 0.97 seconds. Timings exclude speech recognition and actions in real apps.

[**Full HTML report**](docs/benchmarks/report.html#en) · [Data CSV](docs/benchmarks/navigation.csv) · [Benchmark script](scripts/bench-recall.mjs)

## Get started

Requires an Apple Silicon Mac with macOS 14 or later. The native executor, audio and embedding helpers come prebuilt. No source checkout or Xcode required.

### Install a host plugin

Use the [standalone plugin pack](https://github.com/aninstein/openskydive/releases/download/v1.1.0/openskydive-plugins-1.1.0.tar.gz) with Codex, Claude Code or TRAE CLI, or get the [native DSH plugin](https://github.com/aninstein/openskydive/releases/download/v1.1.0/dsh-openskydive-1.1.0.tgz). No separate CLI installation is needed. [**Installation commands by host →**](docs/plugins.md)

### Install the CLI

The Homebrew package includes Node.js.

```sh
brew install aninstein/tap/openskydive
```

Alternatively, install the GitHub release with npm and Node.js 22.19+.

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.1.0/openskydive-1.1.0.tgz
```

Run `openskydive doctor` to check access. For local vision, `openskydive install` downloads Qwen3-VL 4B and its runtime once (several GB). Add `--no-model` to project setup to use host planning without the download.

[Downloads and checksums](https://github.com/aninstein/openskydive/releases/tag/v1.1.0) · This release is ad hoc signed and has not been notarized by Apple. Verify downloads against SHA256SUMS on the release page.

### Set up MCP

After installing the CLI, switch to the root of the project where you use Codex. Run these commands to register the MCP server, install [project instructions](skills/openskydive/SKILL.md) and check the environment.

```sh
openskydive install --codex
openskydive doctor
openskydive settings
```

Add `--dry-run` to the first command to preview changes. For Claude Code, TRAE IDE, OpenCode or DSH, replace `--codex` with `--claude`, `--trae`, `--opencode` or `--dsh`. Other MCP clients that support stdio can launch `openskydive mcp`. [Host setup guide](docs/cli.en.md#connect-an-agent)

Reopen the project session, open a page with a search box and ask your agent to try this task.

> Use OpenSkydive locally to point an arrow at the search box on this page. Don’t click or type.

### Use the CLI

After installing the CLI, prepare the local model and check permissions. Skip this setup if you already configured MCP.

```sh
openskydive install
openskydive doctor
openskydive settings
```

Open a page with a search box. Run the command below in Terminal and switch back to the page when prompted.

```sh
openskydive local '{"mode":"guide","goal":"Point an arrow at the search box on the current page"}'
```

An arrow should point to the search box without changing its contents. Run `openskydive schema` to inspect the available parameters or `openskydive memory` to check [local memory](docs/cli.en.md#automatic-local-memory).

## LiveClick · 15 mouse challenges

**819 out of 820 points in this run.** Across eight click rounds, all 40 targets were hit three times with no misses. All four drag rounds and three timed holds earned points. The only deduction was for releasing a slider at 44.1% instead of 44%.

[![Clicking Chinese character targets, dragging a watermelon along an S-shaped track and holding a ring for one second](docs/media/liveclick.gif)](docs/media/liveclick.mp4)

[**Full recording · 1:17**](docs/media/liveclick.mp4) · [Scorecard](docs/media/liveclick-result.png) · [Drag and hold details](docs/media/liveclick-gestures.png) · [Challenge rules (Chinese)](examples/LiveClick/README.md)

The local Qwen3-VL 4B model chose the strategy. A controller located targets, tracks and rings in screenshots and executed macOS mouse events. The controller was built for this evaluation and is separate from the MCP server and CLI. The preview shows seconds 6–14 of the same run.

## From cloning Erupt to saving an admin form

The local Qwen3-VL 4B model cloned Erupt in Terminal, started a build in IntelliJ IDEA and waited for Maven to package 48 modules before deploying a container. It opened the container in Docker to confirm its status was `Running`, then registered an account and signed in to Erupt. Under **System Management → Data Dictionary**, it added a shipping method, saved it and refreshed the list to verify the result.

[![Entering a code, name and note for a shipping method in Erupt, then saving and refreshing the list](docs/media/erupt.gif)](docs/media/erupt.mp4)

**[Full recording · 2:40](docs/media/erupt.mp4)** · [Sign in and verify after a restart · 0:17](docs/media/erupt-recheck.mp4) · [Timeline and test conditions (Chinese)](docs/benchmarks.md#录屏与核验)

Skip to 1:47 for Docker, 1:58 for registration or 2:17 for the admin form. The video combines macOS window recordings. The model chose actions from a limited set of evaluation tools. A local extension handled registration. Sign-in and the data dictionary used Erupt’s own interface.

## Browser tasks

> Open Google in Chrome, search for SwiftUI and open the first result. Explain each step as you go.

![The assistant points to the search box, relocates the button after suggestions appear, and highlights and opens Apple's developer documentation](docs/media/browser.gif)

**[Download the 32-second recording at original speed](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4)** · The preview shows the first task at twice the recorded speed. The full video also includes a second task finding Python documentation. Both tasks use the local executor to operate Chrome.

## More examples

| Complete three rounds of word matching across apps | Adjust settings and watch a drawing change |
| --- | --- |
| ![Three rounds of LiveWord matching and a completion receipt](docs/media/visual-practice.gif) | ![A local vision model selects nine petals, a celadon palette and a light trail](docs/media/orbit.gif) |
| [13-second recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) | [22-second Orbit Lab recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4) |

The host agent can use `openskydive report` to present verified results as text, tables or charts. [Workflow examples (Chinese)](docs/agent-workflows.md) · [Evaluation scope (Chinese)](docs/benchmarks.md)

## Models and privacy

- Run `openskydive config` to open recommended models and online API settings. Use `openskydive store` to browse local vision model variants from Ollama. [Model demos](docs/demos.en.md) · [CLI and model configuration](docs/cli.en.md).
- CLI and MCP write task summaries to `~/.openskydive/logs/` by default. These can contain private text. Set `OPENSKYDIVE_NO_LOG=1` before launching the process to disable new logs.
- Local mode analyzes the screen on your Mac. With your consent, step-by-step collaboration can share controls on the main screen and recognized text with the host agent. Hide sensitive windows before starting, and take over for sign-ins, payments, sending messages or deleting data.

[Architecture (Chinese)](docs/agent-architecture.md) · [DSH compatibility](docs/compat.en.md) · [Third-party notices](NOTICE.md) · [GPL v3](LICENSE)
