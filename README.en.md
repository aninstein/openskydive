<p align="center">
  <a href="https://www.openskydive.cn/"><img src="brand/light.svg" width="72" height="72" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="https://www.openskydive.cn/">Website</a> · <a href="https://www.openskydive.cn/docs.en.html">Product docs</a> · <a href="#how-does-openskydive-differ-from-skydive">Architecture</a> · <a href="#get-started">Get started</a> · <a href="#navigation-benchmark">Benchmark</a> · <a href="docs/demos.en.md">Demos</a> · <a href="docs/cli.en.md">MCP &amp; CLI</a> · <a href="README.md">简体中文</a>
</p>

**Give your AI agent control of your Mac.** OpenSkydive is an open-source MCP server and CLI that finds controls, uses the mouse and keyboard, and checks the screen again to verify the result.

[![Watch the 96-second OpenSkydive introduction. See an editor search, the MCP and CLI architecture, and how the agent checks the result.](docs/media/intro.webp)](https://cdn.jsdelivr.net/gh/aninstein/openskydive@v1.4.1/docs/media/intro.mp4)

**[▶ Project overview · 01:36](https://cdn.jsdelivr.net/gh/aninstein/openskydive@v1.4.1/docs/media/intro.mp4)** · [Full PyCharm walkthrough · 07:26](https://www.openskydive.cn/) · [Download the short video](docs/media/intro.mp4)

How do you know a shortcut actually opened project search? Follow one request as OpenSkydive inspects the window, reuses a learned action and checks for the search panel. **Mandarin AI narration with burned-in Chinese captions.**

- [Set up MCP](#set-up-mcp) to let Codex, Claude Code or another agent plan tasks and call OpenSkydive tools.
- [Use the CLI](#use-the-cli) to run a task from Terminal or a script. Start by pointing to a search box without clicking it.

## How does OpenSkydive differ from Skydive?

Skydive uses ChatGPT’s real-time model to decide what to do next. With OpenSkydive, your agent keeps the project context and controls your Mac through the CLI or MCP. The host plans and verifies each step. Live is optional for real-time interaction.

<picture>
  <source media="(max-width: 740px)" srcset="docs/media/skydive-comparison.mobile.en.svg">
  <img src="docs/media/skydive-comparison.en.svg" alt="Skydive streams the screen and voice to an OpenAI model. With OpenSkydive, a host agent calls the same engine via the CLI or MCP. Live is optional for real-time interaction. Results return to the agent.">
</picture>

## Get started

Requires an Apple Silicon Mac with macOS 14 or later. The native executor and audio helper come prebuilt. No source checkout or Xcode required.

### Install a host plugin

Already using the CLI? Register this checkout with `codex plugin marketplace add "$PWD"`, then run `codex plugin add openskydive@openskydive-local`. Select OpenSkydive in a new session for desktop guidance, screen annotations, scheduling and project memory. Enable only one integration per host.

Use the [standalone plugin pack](https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-plugins-1.4.1.tar.gz) with Codex, Claude Code or TRAE CLI, or get the [native DSH plugin](https://github.com/aninstein/openskydive/releases/download/v1.4.1/dsh-openskydive-1.4.1.tgz). No separate CLI installation is needed. [**Installation commands by host →**](docs/plugins.md)

### Install the CLI

The Homebrew package includes Node.js.

```sh
brew install aninstein/tap/openskydive
```

Alternatively, install the GitHub release with npm and Node.js 22.19+.

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-1.4.1.tgz
```

Run `openskydive doctor` to check permissions. For Live tasks, [configure a Live model](docs/cli.en.md#choose-one-live-model) by protocol, endpoint, model ID and API key. Recommendations are optional. Installation does not automatically download weights.

[Downloads and checksums](https://github.com/aninstein/openskydive/releases/tag/v1.4.1) · This release is ad hoc signed and has not been notarized by Apple. Verify downloads against SHA256SUMS on the release page.

### Set up MCP

After installing the CLI, switch to the root of the project where you use Codex. Run these commands to register the MCP server, install [project instructions](skills/openskydive/SKILL.md) and check the environment.

```sh
openskydive install --codex
openskydive doctor
```

Add `--dry-run` to the first command to preview changes. For Claude Code, TRAE IDE, OpenCode or DSH, replace `--codex` with `--claude`, `--trae`, `--opencode` or `--dsh`. Other MCP clients that support stdio can launch `openskydive mcp`. [Host setup guide](docs/cli.en.md#connect-an-agent)

Reopen the project session, open a page with a search box and ask your agent to try this task.

> Use OpenSkydive locally to point an arrow at the search box on this page. Don’t click or type.

### Use the CLI

Check permissions first. Only the standalone Live example below needs a model configuration.

```sh
openskydive config
openskydive doctor
openskydive settings
```

Open a page with a search box. Run the command below in Terminal and switch back to the page when prompted.

```sh
openskydive vision '{"mode":"guide","goal":"Point an arrow at the search box on the current page"}'
```

An arrow should point to the search box without changing its contents. Run `openskydive schema` to inspect the available parameters.

## Trace Erupt login in IntelliJ IDEA

Why can a correct password still leave you without a login token? OpenSkydive studies the editor, clicks through to method definitions and returns to the caller. A click-through overlay tracks password checks, two-factor verification and token issuance.

[![Watch the 75-second demo in Mandarin · Trace Erupt login in IntelliJ IDEA](docs/media/erupt-login.webp)](https://www.openskydive.cn/assets/erupt-login.mp4)

[▶ Watch the 75-second demo in Mandarin](https://www.openskydive.cn/assets/erupt-login.mp4) · CLI + MCP 1.4.0 · One continuous screen recording. A local script synchronizes mouse actions with prerecorded narration.

## LiveClick · 15 mouse challenges

**819 out of 820 points in this run.** Across eight click rounds, all 40 targets were hit three times with no misses. All four drag rounds and three timed holds earned points. The only deduction was for releasing a slider at 44.1% instead of 44%.

[![Clicking Chinese character targets, dragging a watermelon along an S-shaped track and holding a ring for one second](docs/media/liveclick.gif)](docs/media/liveclick.mp4)

[**Full recording · 1:17**](docs/media/liveclick.mp4) · [Scorecard](docs/media/liveclick-result.png) · [Drag and hold details](docs/media/liveclick-gestures.png) · [Challenge rules (Chinese)](examples/LiveClick/README.md)

In this earlier demo, the local Qwen3-VL 4B model chose the strategy. A controller located targets, tracks and rings in screenshots and executed macOS mouse events. The controller was built for this evaluation and is separate from the MCP server and CLI. The preview shows seconds 6–14 of the same run.

The current source includes [general visual control](docs/cli.en.md) for CLI and MCP. The score above belongs to the earlier evaluation.

## From cloning Erupt to saving an admin form

In this earlier demo, the local Qwen3-VL 4B model cloned Erupt in Terminal, started a build in IntelliJ IDEA and waited for Maven to package 48 modules before deploying a container. It opened the container in Docker to confirm its status was `Running`, then registered an account and signed in to Erupt. Under **System Management → Data Dictionary**, it added a shipping method, saved it and refreshed the list to verify the result.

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

- [Live settings](docs/cli.en.md#choose-one-live-model) apply to the floating window, CLI and MCP. The selected provider can receive submitted text, transcripts, relevant memories, UI labels and screenshots. Keys go to macOS Keychain. OpenSkydive-9B needs a separate authenticated HTTPS gateway and receives tasks and screen frames. Dictation is configured separately.
- CLI and MCP write task summaries to `~/.openskydive/logs/` by default. These can contain private text. Set `OPENSKYDIVE_NO_LOG=1` before launching the process to disable new logs.
- Local mode analyzes the screen on your Mac. With your consent, step-by-step collaboration can share controls on the main screen and recognized text with the host agent. Hide sensitive windows before starting, and take over for sign-ins, payments, sending messages or deleting data.

[Architecture (Chinese)](docs/agent-architecture.md) · [DSH compatibility](docs/compat.en.md) · [Third-party notices](NOTICE.md) · [GPL v3](LICENSE)

### Host operations and local memory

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
