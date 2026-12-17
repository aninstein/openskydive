# Source and attribution

OpenSkydive is a continuation of the author's [DSH Spacedive](https://github.com/aninstein/dsh-spacedive) work. The combined distribution uses the [GPL v3](LICENSE). The original [Spacedive notice](docs/Spacedive-LICENSE) and third-party notices are retained.

The [dsh-pet core](src/pet) is vendored unmodified from [ysyyhhh/dsh-pet a17346b](https://github.com/ysyyhhh/dsh-pet/tree/a17346b9c41efb4220f387216008928bba652e0e/src/core), copyright 2026 sereinmono and dsh-pet contributors, under the [MIT license](src/pet/LICENSE). The React panel feeds task transitions into this state machine and renders an original paper plane indicator. No sprite packs or desktop companion processes from that project are bundled.

[Skydive](https://openai.com/index/meet-skydive/) is an interaction reference. [dsh-skydive](https://github.com/howtomakeaname/dsh-skydive) informed the use of batch operations and streaming. [nafisfaysal/OpenSkydive](https://github.com/nafisfaysal/OpenSkydive) provided a comparison point for desktop interaction. These projects are not bundled. There is no affiliation with or endorsement by OpenAI.

[Freefall](https://github.com/walidboulanouar/freefall) informed the default local model choice. The unmodified [OnDeviceSpeech.swift](native/Freefall/OnDeviceSpeech.swift) from [Freefall 8fc22dd](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/OnDeviceSpeech.swift) is compiled into the native helper under the [MIT license](native/Freefall/LICENSE). OpenSkydive uses its on-device capability check, authorization, locale and request factory. Microphone capture, partial transcripts, queue commands and provider configuration are implemented here.

Optional local inference downloads [Ollama](https://github.com/ollama/ollama/releases/tag/v0.40.23) and [Qwen3-VL](https://ollama.com/library/qwen3-vl:4b-instruct) separately. Their terms apply to those downloads.

The standalone Mac package embeds a Node.js binary with its distribution license in Contents/Resources/Node-LICENSE. The package also includes Freefall-LICENSE and Spacedive-LICENSE. The optional Doubao speech client uses the Volcengine HTTP APIs.
