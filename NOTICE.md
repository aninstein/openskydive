# Source and attribution

OpenSkydive is a continuation of the author's [DSH Spacedive](https://github.com/aninstein/dsh-spacedive) work. The combined distribution uses the [GPL v3](LICENSE). The original [Spacedive notice](docs/Spacedive-LICENSE) and third-party notices are retained.

The [dsh-pet core](src/pet) is vendored unmodified from [ysyyhhh/dsh-pet a17346b](https://github.com/ysyyhhh/dsh-pet/tree/a17346b9c41efb4220f387216008928bba652e0e/src/core), copyright 2026 sereinmono and dsh-pet contributors, under the [MIT license](src/pet/LICENSE). The React panel feeds task transitions into this state machine and renders an original canopy indicator. No sprite packs or desktop companion processes from that project are bundled.

[Skydive](https://openai.com/index/meet-skydive/) is an interaction reference. [dsh-skydive](https://github.com/howtomakeaname/dsh-skydive) informed the use of batch operations and streaming. [nafisfaysal/OpenSkydive](https://github.com/nafisfaysal/OpenSkydive) provided a comparison point for desktop interaction. These projects are not bundled. There is no affiliation with or endorsement by OpenAI.

[Freefall 0.3.0 · 8fc22dd](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources) supplies [MIT-licensed Swift components](native/Freefall/LICENSE) compiled into both native builds. [OnDeviceSpeech](native/Freefall/OnDeviceSpeech.swift), [FrameGate](native/Freefall/FrameGate.swift), [SeenCommands](native/Freefall/SeenCommands.swift) and [OpenTarget](native/Freefall/OpenTarget.swift) are unchanged. [Safety](native/Freefall/Safety.swift) adapts the session clock, frame history and input arbitration to our event tag and Escape key. [ElementCheck](native/Freefall/ElementCheck.swift) contains the snapshot and comparison definitions from ElementTable.swift. The native stream, Node bridge, local planner and voice correction UI are integrated here. The Freefall Python service is not bundled.

[ElementContext.swift](native/Freefall/ElementContext.swift) is copied unchanged from [Freefall 67d3757](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/ElementContext.swift) under the same [MIT license](native/Freefall/LICENSE). OpenSkydive uses its accessibility layer, control naming and secure field rules. The ordinal selector in src/realtime.mjs adapts the reading order from [match_ax](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/resolve.py#L156-L191) with exact-name and same-role constraints.

[EdgeGlow](https://github.com/xieren58/EdgeGlow/blob/main/Sources/GlowWindow.swift), copyright 2025 EdgeGlow, is distributed under the [MIT license](docs/EdgeGlow-LICENSE). [EdgeGlow.swift](native/EdgeGlow.swift) adapts the four-layer screen overlay to the native task and chat state. Both native bundles include EdgeGlow-LICENSE.

Optional local inference downloads [Ollama](https://github.com/ollama/ollama/releases/tag/v0.40.23) and [Qwen3-VL](https://ollama.com/library/qwen3-vl:4b-instruct) separately. Their terms apply to those downloads.

The standalone Mac package embeds a Node.js binary with its distribution license in Contents/Resources/Node-LICENSE. The package also includes Freefall-LICENSE and Spacedive-LICENSE. The optional Doubao speech client uses the Volcengine HTTP APIs.

The standalone plugin pack and Homebrew bottle include Node.js (see NODE-LICENSE) and Playwright Core (license and notices in runtime/node_modules/playwright-core). The [release tag](https://github.com/aninstein/openskydive/releases) links each distribution to the corresponding source.

### LiveKit Agents JS and Microsoft UFO

The local voice endpoint estimator includes LiveKit's DynamicEndpointing and
ExpFilter (livekit/agents-js f45d63ad06d10bf97b0702e84aeb8836ee5d3f63).
Copyright 2024, 2026 LiveKit, Inc. Apache-2.0. See src/vendor/livekit/LICENSE
and src/vendor/livekit/NOTICE. TypeScript was converted to standalone JS.
No LiveKit model weights or cloud service are included.

The single-use confirmation flow and its test cases adapt Microsoft's UFO
app_agent_processing_strategy.py and test_app_agent_confirmation.py
(microsoft/UFO eae3c0a8d168c47cb10df0652e293e092eda1078).
The AX/OCR overlap filter in src/visual-locator.mjs adapts target_info_iou
and merge_target_info_list from ufo/automator/ui_control/screenshot.py
at the same revision, retaining distinct labels and using xywh rectangles.
Copyright (c) Microsoft Corporation. MIT. See src/vendor/UFO-LICENSE.

### video-to-skill

The speech-to-shot assignment in src/teaching-timeline.mjs was adapted from
[brenoepics/video-to-skill, align.rs](https://github.com/brenoepics/video-to-skill/blob/0343cb4/crates/extractor/src/timeline/align.rs)
(revision 0343cb4). Copyright (c) 2026 Breno Epics. [MIT license](docs/licenses/video-to-skill.txt).

### Approximate Labs OpenSkydive

`src/official_motor/` contains the Python motor protocol, system prompt, desktop frame utilities, motor client and control loop from [Approximate Labs OpenSkydive](https://github.com/approximatelabs/OpenSkydive/tree/2f2d22dba34b67c223f39684430e4adb90030dfb/openskydive), revision 2f2d22dba34b67c223f39684430e4adb90030dfb. See the included Apache-2.0 LICENSE and NOTICE. The local runner adds an executor factory for the Mac input bridge. The HTTP motor client is not used for MLX inference. No SASH patch or upstream Python platform drivers are bundled. Model weights are separate downloads subject to their respective model cards.

[MotorExecutor.swift](native/MotorExecutor.swift) adapts the six-slice executor and chunk definitions in [SkydiveCore](https://github.com/approximatelabs/OpenSkydive/tree/2f2d22dba34b67c223f39684430e4adb90030dfb/macos/Sources/SkydiveCore). [MotorDevice.swift](native/MotorDevice.swift) adapts the ANSI key map and modifier translation in SkydiveMac/EventInjector.swift at that revision. Local changes include main-actor scheduling, JSON decoding, display transforms, input ownership, release tracking and overlay feedback. Copyright 2026 Approximate Labs. See [LICENSE](src/official_motor/LICENSE) and [NOTICE](src/official_motor/NOTICE).

The step guidance formatter in `src/official_motor/guidance.mjs` is extracted
from [affordance/motor.tsx](https://github.com/approximatelabs/OpenSkydive/blob/2f2d22dba34b67c223f39684430e4adb90030dfb/affordance/motor.tsx#L580-L622)
at the same revision. Type annotations were removed and the formatter is
exported as an ES module. The Mac integration adapts the coordinator's
stall and directive-consumption behavior. Apache-2.0, see the bundled notices.

### MiG-NJU MiniSkydive

`src/mini_skydive/frames.py` contains the in-memory ScreenFrame fields and
the downscaling and temporal sampling methods from [MiniSkydive](https://github.com/MiG-NJU/MiniSkydive/tree/cfda1e9ccc6607627a0d1f816f83040b16af5dff/src/skydive_agent)
(types.py and agent/runtime.py), revision cfda1e9ccc6607627a0d1f816f83040b16af5dff.
The extracted routines are grouped under MotionFrames with only their local
dependencies. Apache-2.0, see `src/mini_skydive/LICENSE`.
