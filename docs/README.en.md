# OpenSkydive

**Give Codex, Claude Code, OpenCode or DSH control of Mac apps through MCP or the CLI.** Ask your agent to point out a control, type into a field, switch windows or check what changed. Pause or take over from the floating window.

[Get started](#get-started) · [Demo library](demos.md) · [CLI reference](cli.md) · [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop) · [中文](../README.md)

> Open Google in Chrome, search for SwiftUI and open the first result. Show me each step.

![The assistant locates the search box, marks the result and opens Apple's documentation](media/browser.gif)

[Download the 32-second recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4). The first task runs with on-screen guidance. The second opens the Python documentation directly. Both use the packaged desktop worker and Chrome accessibility controls. The preview plays at twice the recorded speed.

## What can it do?

- **Guide you.** Ask for an arrow, a ring or a text label over a control, then click it yourself.
- **Carry out a task.** With permission, the agent can enter text, click a named control and check the resulting screen. Watch [three rounds of visual matching](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) or [a local model changing an interactive drawing](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4).
- **Use project knowledge.** Your agent reads your skills, identifies the target and passes along the relevant constraints. It can ask you to resolve ambiguity through the floating window.

For a standalone Mac app with conversations, memory and skills, see [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop).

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

The installer registers the project MCP server and skill and prepares Qwen3-VL 4B by default. Run `openskydive settings` to check Screen Recording and Accessibility permissions. Reopen the project session, then ask the agent to point to the search box on a page without clicking it.

Local mode processes the screen on the Mac. With your consent, step-by-step mode can share controls and recognized text with the host agent. Hide sensitive windows before starting.

[Model browser recording](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/catalog-tour.mp4) · [DSH compatibility guide](compat.en.md) · [Notices](../NOTICE.md) · [License](../LICENSE)
