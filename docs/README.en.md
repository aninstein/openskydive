<p align="center">
  <a href="http://www.harnessmono.com/"><img src="../brand/light.svg" width="128" height="128" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="http://www.harnessmono.com/">Website</a> · <a href="http://www.harnessmono.com/docs.en.html">Product docs</a> · <a href="#get-started">Get started</a> · <a href="demos.en.md">Demos</a> · <a href="cli.en.md">CLI &amp; MCP</a> · <a href="https://github.com/aninstein/openskydive-desktop/blob/main/docs/README.en.md">Desktop</a> · <a href="../README.md">简体中文</a>
</p>

OpenSkydive is an open-source Mac assistant that responds to your voice in real time. It can search, click, type and check the results. Connect it to an agent like Codex or Claude Code, or use the standalone desktop app.

## LiveClick mouse challenge

**819 out of 820 points.** Across eight click rounds, the controller hit each of 40 targets three times without a single miss. It also scored on all four drags and three timed holds. The one point came off for releasing a slider at 44.1% instead of 44%.

[![Clicking targets, dragging a watermelon along an S-shaped track and holding a ring for one second](media/liveclick.gif)](media/liveclick.mp4)

[Full 15-round recording · 1:17](media/liveclick.mp4) · [Scorecard](media/liveclick-result.png) · [Gesture details](media/liveclick-gestures.png) · [Challenge rules](../examples/LiveClick/README.md)

The local Qwen3-VL 4B model chose the strategy. A test-only controller located targets, tracks and rings in screenshots and sent macOS mouse events. The app does not include this controller. The preview shows seconds 6–14 of the same run.

## From cloning Erupt to saving a form

Qwen3-VL 4B cloned Erupt in Terminal, started a build in IntelliJ IDEA and waited for Maven to package 48 modules. It deployed the container, checked for `Running` in Docker Desktop, registered an account and signed in. It then saved a shipping method in the data dictionary and refreshed the list to verify it.

[![Adding a shipping method to the Erupt data dictionary](media/erupt.gif)](media/erupt.mp4)

[Full recording · 2:40](media/erupt.mp4) · [Sign in and verify after a restart · 0:17](media/erupt-recheck.mp4) · [Test setup in Chinese](benchmarks.md#录屏与核验)

Skip to 1:47 for Docker Desktop, 1:58 for registration or 2:17 for the form. The video combines macOS window recordings. The model chose from a limited set of test tools. Registration used a local extension. Sign-in and the data dictionary used Erupt’s own interface.

## Browser guidance

> Open Google in Chrome, search for SwiftUI and open the first result. Show me each step.

![The assistant locates the search box, marks the result and opens Apple's documentation](media/browser.gif)

[Download the 32-second recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4). The first task runs with on-screen guidance. The second opens the Python documentation directly. Both use the packaged desktop worker and Chrome accessibility controls. The preview plays at twice the recorded speed.

## Results in the floating window

Your agent can review a local task log, check the sources and run `openskydive report` to show text, tables or charts above the input field. Collapse the card to keep typing.

<img src="media/result-panel.png" width="238" alt="A chart above the floating input field">

## What can it do?

- **Guide you.** Ask for an arrow, a ring or a text label over a control, then click it yourself.
- **Carry out a task.** With permission, the agent can enter text, click a named control and check the resulting screen. Watch [three rounds of visual matching](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) or [a local model changing an interactive drawing](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4).
- **Use project knowledge.** Your agent reads your skills, identifies the target and passes along the relevant constraints. It can ask you to resolve ambiguity through the floating window.

| Three rounds of word matching | Adjust a live drawing |
| --- | --- |
| ![LiveWord matching three words](media/visual-practice.gif) | ![Changing the petals, color and lighting in Orbit Lab](media/orbit.gif) |

For a standalone Mac app with conversations, memory and skills, see [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop/blob/main/docs/README.en.md).

## Get started

Use an Apple Silicon Mac with macOS 14 or later, Xcode Command Line Tools, Node.js 22.19+ and npm.

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm install -g "./$(npm pack --ignore-scripts --silent)"
```

In the root of your target project, run the following for Codex. Substitute `--claude`, `--opencode` or `--dsh` for other hosts. Add `--dry-run` to preview the changes.

```sh
openskydive install --codex
openskydive doctor
```

The installer registers the project MCP server and skill and prepares Qwen3-VL 4B by default. Run `openskydive settings` to check Screen Recording and Accessibility permissions. Reopen the project session, open a page with a search box and try this request.

> Use OpenSkydive locally to point an arrow at the search box on this page. Don’t click or type. If you see several search boxes, ask me which one I mean.

## Models and privacy

Use `openskydive config` to choose a model or configure an online API. Run `openskydive store` to browse local vision models. The CLI and MCP write task summaries to `~/.openskydive/logs/`. These can contain private text. Set `OPENSKYDIVE_NO_LOG=1` before launch to stop writing new logs.

Local mode processes the screen on the Mac. With your consent, step-by-step mode can share controls and recognized text with the host agent. Hide sensitive windows before starting. Take over for sign-ins, payments, sending messages or deleting data.

[Model browser recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/catalog-tour.mp4) · [DSH compatibility guide](compat.en.md) · [Notices](../NOTICE.md) · [License](../LICENSE)
