# Source and attribution

OpenSkydive is a continuation of the author's [DSH Spacedive](https://github.com/aninstein/dsh-spacedive) work. The combined distribution uses the [GPL v3](LICENSE). The original [Spacedive notice](docs/Spacedive-LICENSE) and third-party notices are retained.

The [dsh-pet core](src/pet) is vendored unmodified from [ysyyhhh/dsh-pet a17346b](https://github.com/ysyyhhh/dsh-pet/tree/a17346b9c41efb4220f387216008928bba652e0e/src/core), copyright 2026 sereinmono and dsh-pet contributors, under the [MIT license](src/pet/LICENSE). The React panel feeds task transitions into this state machine and renders an original canopy indicator. No sprite packs or desktop companion processes from that project are bundled.

[Skydive](https://openai.com/index/meet-skydive/) is an interaction reference. [dsh-skydive](https://github.com/howtomakeaname/dsh-skydive) informed the use of batch operations and streaming. [nafisfaysal/OpenSkydive](https://github.com/nafisfaysal/OpenSkydive) provided a comparison point for desktop interaction. These projects are not bundled. There is no affiliation with or endorsement by OpenAI.

[Freefall 0.3.0 · 8fc22dd](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources) supplies [MIT-licensed Swift components](native/Freefall/LICENSE) compiled into both native builds. [OnDeviceSpeech](native/Freefall/OnDeviceSpeech.swift), [FrameGate](native/Freefall/FrameGate.swift), [SeenCommands](native/Freefall/SeenCommands.swift) and [OpenTarget](native/Freefall/OpenTarget.swift) are unchanged. [Safety](native/Freefall/Safety.swift) adapts the session clock, frame history and input arbitration to our event tag and Escape key. [ElementCheck](native/Freefall/ElementCheck.swift) contains the snapshot and comparison definitions from ElementTable.swift. The native stream, Node bridge, local planner and voice correction UI are integrated here. The Freefall Python service is not bundled.

[EdgeGlow](https://github.com/xieren58/EdgeGlow/blob/main/Sources/GlowWindow.swift), copyright 2025 EdgeGlow, is distributed under the [MIT license](docs/EdgeGlow-LICENSE). [EdgeGlow.swift](native/EdgeGlow.swift) adapts the four-layer screen overlay to the native task and chat state. Both native bundles include EdgeGlow-LICENSE.

Optional local inference downloads [Ollama](https://github.com/ollama/ollama/releases/tag/v0.40.23) and [Qwen3-VL](https://ollama.com/library/qwen3-vl:4b-instruct) separately. Their terms apply to those downloads.

The standalone Mac package embeds a Node.js binary with its distribution license in Contents/Resources/Node-LICENSE. The package also includes Freefall-LICENSE and Spacedive-LICENSE. The optional Doubao speech client uses the Volcengine HTTP APIs.

## OpenSkydive 1.0 desktop packages

The optional compatibility build retains the original DSH package identifier `dsh-openskydive`. Both desktop editions include Node.js 24.23.0, Ollama 0.40.23, a CPython 3.11.11 runtime with Ansible Core 2.19.15 and E2B 2.68.0, and an independent DeepSeek Harness 0.3.0-rc.3 Web runtime. The Python and npm archives retain package license files and metadata. See [Python requirements](runtime/requirements.txt) and [compatibility lockfile](runtime/compat/package-lock.json). Corresponding upstream code is available from [Ansible](https://github.com/ansible/ansible/tree/v2.19.15), [E2B](https://github.com/e2b-dev/E2B), [CPython](https://github.com/python/cpython/tree/v3.11.11) and [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

The full edition additionally carries the unmodified Ollama Qwen3-VL 4B Instruct layers, including the Apache 2.0 license. Other model downloads are optional. Review the license on the model's own page before redistributing its weights. Neither desktop archive nor any weights, personal data or runtime installation are tracked in this repository.

The CLI and MCP use [sqlite-vec](https://github.com/asg017/sqlite-vec) by Alex Garcia under its MIT or Apache license. macOS supplies the NaturalLanguage models locally.

The standalone plugin pack and Homebrew bottle include Node.js (see NODE-LICENSE), Playwright Core (license and notices in runtime/node_modules/playwright-core), and [sqlite-vec 0.1.9](docs/sqlite-vec-LICENSE). The [release tag](https://github.com/aninstein/openskydive/releases) links each distribution to the corresponding source.
