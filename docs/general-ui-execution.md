# 从当前界面找到下一步

2026-12-22 · [实施与实机记录](live-v3-status.md) · [源码取舍](live-refactor-sources.md) · [验证数据](benchmarks/live-v3-recheck.json)

用户决定目标，执行器只为下一步选一个当前可用的控件。新功能只要向系统暴露可访问角色、名称和位置，就可以参与现有定位。无文字、同名、被遮挡和已失效是四种不同的问题。把它们都交给整屏模型重试，会让定位错误表现为响应慢。

## 直接对照上游源码

| 读到的实现 | OpenSkydive 采用的部分及边界 |
| --- | --- |
| Freefall [Resolver.find](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/resolve.py#L290-L388) 先查可访问性树，等新表或新帧，再由可选选择器挑编号，最后才给视觉定位器最新图片。视觉调用允许等待 15 秒。 | [原生采集](../native/Screen.swift) 直接调用原样引入的 [ElementContext](../native/Freefall/ElementContext.swift) 读取名称、占位文字、帮助和所属层。无名按钮有有效边界时也保留。[直接定位](../src/realtime.mjs) 移植 [match_ax](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/resolve.py#L156-L191) 的阅读顺序，按明确序号从同角色、同名候选中选择。没有照搬模糊同分时取最上方控件的策略。 |
| Freefall [重规划监听](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/brain/loop.py#L2063-L2097) 区分微小变化、已知动态区和新变化。 | 沿用 [FrameGate](../native/Freefall/FrameGate.swift)、[LiveScreen](../native/LiveScreen.swift) 和分区文字识别。点击无名按钮前，即使原生节点没换，也检查附近像素是否变了。当前并未移植整套动态区域学习。 |
| UFO² [AppControlInfoStrategy](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/agents/processors/strategies/app_agent_processing_strategy.py#L486-L553) 收集 UIA、可选视觉控件，合并后向 TargetRegistry 注册。默认 [CONTROL_BACKEND](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml#L10-L17) 仅启用 UIA。 | [候选合并](../src/visual-locator.mjs) 移植 [交并比算法](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/automator/ui_control/screenshot.py#L1278-L1343)，以原生控件为主，仅折叠同文且中心接近或交并比超过 0.5 的 OCR 重影。[目标编号](../src/vision.mjs) 限于当前帧。没有引入 Windows 服务或 [OmniParser 推理服务](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/llm/grounding_model/omniparser_service.py#L13-L42)。OCR 本身无法理解无字图标。 |
| LiveKit Agents JS [提前生成](https://github.com/livekit/agents-js/blob/f45d63ad06d10bf97b0702e84aeb8836ee5d3f63/agents/src/voice/agent_activity.ts#L2552-L2613) 在最终文本、上下文、工具及选项匹配后才[复用结果](https://github.com/livekit/agents-js/blob/f45d63ad06d10bf97b0702e84aeb8836ee5d3f63/agents/src/voice/agent_activity.ts#L3788-L3826)。 | 复用已接入的 [DynamicEndpointing 和 ExpFilter](../src/vendor/livekit/endpointing.mjs)。[预判](../src/live-model.mjs) 仅做可取消的意图分类，改口后旧结果失效。LiveKit 能减少语音等待，图标识别仍由本机视觉模型承担。 |

沿用项目现有本机推理进程和原生可访问性接口。上游许可和改动见 [NOTICE](../NOTICE.md)。新增测试直接使用现有 playwright-core。没有增加用户需要启动的服务。

## 运行路径

1. [观察](../native/Screen.swift) 从焦点向上寻找最近的菜单、弹窗、浮层或子窗口，优先遍历其子树。协商了页面身份能力时，[候选](../src/vision.mjs)、[按名称定位和结果匹配](../src/actions.mjs) 使用相同层，背后的文字不算回执。只有层类型，没有同类嵌套浮层的独立标识。
2. [执行循环](../src/local.mjs) 识别明确的单次点击或标注。唯一名称直接绑定到当前坐标。需要选择时，[局部选择器](../src/target-choice.mjs) 只接受当前编号或放弃。它不能生成自定义坐标、键盘操作或新任务。
3. [同帧裁图](../native/Screen.swift) 使用当前层 1 到 12 个无名称控件的外接矩形并保留附近上下文，面积必须小于 36 万像素且小于整屏的 45%。只有本机规划路径请求。明确指图标，或候选只有无名控件和说明文字时，模型只看局部图和相对中心。原生端仍可能生成完整 JPEG，供原有规划器使用。
4. 无关提示挡住目标时，先让模型读当前层控件文字，仅从可撤销的关闭类按钮中选择。关闭后使用动作返回的新画面重新寻找原目标。不能确认可关闭、目标复杂或没有合适的裁图时仍可能进入原规划器。通用关闭词表有语言和语义局限。
5. 发送输入前检查任务代次、焦点、目标和画面。旧观察或已取消推理不能派发。用户接管后，由[重新观察](../src/reobserve.mjs)等原窗口恢复并核对剩余工作。未派发动作才允许重新定位。已经派发但结果不明时禁止重放。窗口或页面无法重新确认、连续变化或输入只完成一部分时仍可能停止。
6. 同一份动作后观察同时支持进度和下一步。明确要求点击且没有结果条件时只报告已派发。存在结果条件时需要新出现的可见证据。复杂任务继续使用现有任务路由和分步验证，不能把一次点击当作业务完成。

## 实测与未解决项

运行 `node scripts/verify-generic-screen.mjs` 和 `node scripts/verify-generic-screen.mjs --cold`。浏览器无外网，页面由测试生成。使用真实 Chrome 可访问性树、截图、鼠标事件与本地 qwen3-vl:4b-instruct。测试适配器替代原生采集和派发，另用 `bash scripts/native-test.sh` 验证 Swift 裁图。计时从 runLocal 开始到读到页面新结果，包含取景、推理和派发，不含浏览器启动、语音、浮窗排队及模型服务进程启动。

| 场景 | 模型调用 | 最后一轮结果 |
| --- | ---: | --- |
| 观察作废后弹出同名目标 | 0 | 119 ms，只点弹层 |
| 提示挡住原目标 | 1 次纯文本 | 291 ms，先关闭，再点击新位置 |
| 三个无字图标，目标依次位于左、中、右 | 每次 1 次局部视觉 | 2017、1774、1796 ms，三次均命中，另计预载 1033 ms |
| 新模型进程，不预载，位置重新排列 | 1 次局部视觉 | 3265 ms，命中一次 |

保留失败样本。首次提示遮挡时，整屏规划两次仍未点中。一次并行编译时，图标选择超出原 1800 ms 预算，又退回整屏规划，4794 ms 后失败。现将局部视觉上限调为 3500 ms，文字选择仍为 1800 ms，选择超时不再向忙碌的同一进程追加更大请求。时间上限不保证定位成功。

**3 至 5 秒仍是完整任务的验收目标。** 真机上一次草稿用了 29554 ms，其中开始请求耗时 20477 ms，期间出现自动让权。该样本没有前台视觉推理。应分开统计取得控制权、采集、模型、派发、反馈和用户操作时间。下轮重点是无可访问节点的纯画布、陌生符号、小图标密集工具栏、多层弹窗、用户跨应用补步和长任务。需要真实跨应用成功率、误点率和端到端 P95，再决定是否增加常驻视觉检测器。
