# 实时协作重构清单

设计评审稿 · 对照 Core 1.4.0 `e2a8177` · [总设计](live-collaboration.md) · [手势协议](keyboard-mouse-gestures.md) · [验收场景](live-collaboration-tests.md) · [代码依据](references/README.md)

下一轮以 [V3 方案](live-refactor-v3.md)为准，含[原子操作](live-refactor-v3.md#atomic)、[宿主回写](live-refactor-v3.md#host)、[主动退出与操作 Codex](live-refactor-v3.md#self-codex)。以下为 P0–P5 历史设计。双窗口和 Live Agent 记忆的接入进度见[CLI / MCP 落地记录](live-v2-status.md)。

本页负责回答「在哪改、接口怎么接、先后顺序、怎样退回」。交互行为看总设计，组合动作字段与手势阶段看专项规范。已接入的功能和验证范围以各阶段验收记录为准。其余设计仍是提案。

**当前施工范围为 CLI 和 MCP。** 重构分支已完成 [P0 基线](live-collaboration-tests.md#cli-mcp-p0)，[P1 实测与边界](live-collaboration-tests.md#cli-mcp-p1)单独记录。两者共用 [engine](../src/engine.mjs) 和 [Bridge](../src/bridge.mjs)，原有参数兼容。后续阶段涉及 Desktop 的工作单独排期。

<a id="p5"></a>

### P5 灵巧手与模型接入

**上一轮评审基线**　[双窗口与串行执行框架](live-execution.md)先将[未完成节点的完整生成窗与当前输入窗合并](live-execution.md#window-merge)，重新标记进度，再与[任务节点窗口](live-execution.md#task-window)一起规划。模型返回完整待办，运行时[分别记录投递状态和执行进度](live-execution.md#delivery-state)，保留已完成历史、只修改未完成部分，分别记录输入和[任务日志](live-execution.md#task-log)。后续按 [E0–E5](live-execution.md#delivery) 验证整单结果、打断恢复和记忆边界。下文列出的当前实现与专项验证不代表这套框架已经上线。

语音优先用于指挥灵巧手。宿主负责对话、检索、业务知识与多任务。Core 负责读屏、指引、教学、执行和回执。停止、暂停、让权仍由本机处理，不排在模型请求之后。[实测范围](live-collaboration-tests.md#cli-mcp-p5)

**CLI / MCP 常驻会话**　[AssistantSession](../native/AssistantSession.swift) 持有会话和麦克风状态，[Panel](../native/Panel.swift) 与 [TaskActivity](../native/TaskActivity.swift) 负责显示。[TaskQueue](../src/tasks.mjs) 和 [LiveSession](../src/live-session.mjs) 分别管理单条指令与协作节点。工作进程退出、单步预算耗尽、语音打断和执行失败均保留文字入口。外层会话不继承上一步的画面、授权或动作票据。

| 功能 | 代码 | 运行方式 |
| --- | --- | --- |
| 绿色运行 | [Assistant](../native/Assistant.swift) | 启动后持续接收。开麦与关麦独立于任务。语音按句入队，停止后丢弃迟到回调 |
| 紫色学习 | [Panel](../native/Panel.swift) → [本机任务](../src/assistant.mjs) | 学习与手把手示范结束回绿。空闲示范最多保留 8 条，2 分钟内只供下一条同应用本地操作参考。持久保存走 P4 |
| 手动停止 | [任务队列](../src/tasks.mjs) | 关麦、退出教学、撤销当前执行和未开始的会话指令。其他工作流保持挂起 |
| 物理键鼠 | [InputOwnership](../native/InputOwnership.swift) → [本机规划](../src/local.mjs) | 先让人操作。松开并静默约 1.2 秒后重新观察。只对明确未派发的动作重新规划。待核验效果不得重放 |

| 功能 | 代码 | 运行方式 |
| --- | --- | --- |
| 空闲浮窗与听写 | [分流](../src/floating-answer.mjs) → [队列](../src/assistant.mjs) | 无回执约束的新输入先入队。宿主回调优先，未配置时用本机对话模型提议能力说明、宿主问答、读屏、指引、操作、画板或澄清。保留本次原话。听写额外提供语音上下文。现有专用命令、模式与原生权限限制可执行范围。模型不得改写目标、签发权限或回放动作 |
| 听写与改口 | [本机听写](../native/Voice.swift) → [语音上下文](../src/voice-launch.mjs) → [意图](../src/floating-answer.mjs) | 本机听写使用应用名提示。语音终稿保留原文，另附同音、混读和改口说明。宿主回调可读 `spoken` 与 `context`。只对整句启动请求提取有限候选。应用名和动作同时误听时，结合明确的下载目录和动词读音判断，无法确认则不派发。模型仅判意图，澄清时不派发，提示重说、文字输入或手把手教学。教学须另行点击开启 |
| 语音启动应用 | [CLI / MCP](../src/engine.mjs) → [原生回执](../native/Routines.swift) | 已授权的单次启动可传 `voiceLaunch:true`。原生端验证前台应用。iTerm2 仅激活应用或通过系统目录打开接口新开下载目录会话，核对前台 PID、新 shell 和 cwd。通用启动器仍拒绝终端，不接受任意路径、脚本或命令行 |
| 改派后的键鼠协同 | [观察](../src/index.mjs) → [当前菜单](../native/Service.swift) | 宿主改派到导航节点后，重新观察当前菜单，只传是否需要快捷键。原任务禁止键盘、人工接管、票据过期时均不能借改派扩大权限 |
| 宿主问答 | [launchAssistant](../src/assistant.mjs) | 嵌入方可提供 `resolveIntent({goal,signal})`，返回 `{intent:"answer",answer}` 或单个 `intent`。回答只显示，重试仍只读。未接入宿主时通用问题提示交给宿主。超时、断线和非法回复均停止。独立 CLI 不自建知识库，未接 Desktop 或外部插件 |
| 能力探测 | [probe](../src/model-probe.mjs) → [运行时握手](../src/live-runtime.mjs) | 权重、引擎、实际推理分开。用合成图和原话测单图、顺序相反的双图、分类与定位。持续适配器还需通过取消、关闭和重连。不能据模型名开启共享 |
| 持续感知 | [engine](../src/engine.mjs) → [runLocal](../src/local.mjs) → [Perception](../src/perception.mjs) | 仅信任嵌入进程提供的本地适配器。即时 `op=local` 显式选择 `live:true`，单独同意 `liveAudio:true` 才能接收对时的系统声音事件。默认关闭。无适配器或断线保留原本机规划，独立听音不受影响 |

#### P5 复合指令与屏幕反馈

[SkyDive 26.1217.1002610 的客户端证据](references/skydive/README.md)可核对 [字段](references/skydive/fields.txt) 和 ARM64 路径。普通点击、墨迹、清除标注分属不同动作。光标有独立轨迹，回复进度保存显示代次与指令修订，输入保护可以要求新画面。可对照本机 `local/paths/100361400.asm`、`1002918b8.asm` 和 `100a498bc.asm`。这些证据无法还原上游模型、服务端规划、完整 Swift 源码或原版成功率。下表是本项目的实现选择。

| 功能 | 代码 | 执行与验收 |
| --- | --- | --- |
| 连续指令 | [意图](../src/floating-answer.mjs) → [执行入口](../src/assistant.mjs) → [规划](../src/workflow.mjs) | 浮窗由模型判断意图。一般的「打开应用，继续搜索」将已验证的应用标识交给下一步，连读无标点也可识别。前台变化须重新核对。打开应用只完成启动步骤。 |
| 单人消息 | [本地控制](../src/local.mjs) → [会话核验](../src/message.mjs) | CLI 浮窗、本机命令与 MCP 本地控制共用执行器。仅从明确指令绑定应用、联系人和原文。找搜索框 → 核对唯一联系人 → 核对会话标题、空编辑框 → 输入后重读草稿 → 最多提交一次。歧义、改口不清或已有草稿时交还用户。模型不能补写正文。 |
| 让权与结果 | [原生服务](../native/Service.swift) → [队列](../src/tasks.mjs) | 取首帧时等待人工输入结束，推理期间丢弃旧坐标。发出前复核窗口、屏幕和文本。连续两帧看到新增的己方气泡且草稿消失才记为 `message-visible`，仅表明本地可见。结果不明返回 `send-unknown`，禁止自动补发。 |
| 点击与讲解 | [输入](../native/Input.swift) · [光标](../native/AgentCursor.swift) · [页面说明](../native/PageReply.swift) | 点击只移动、短尾迹、按下。明确指引和示教保留标注。多行或超过 78 字的浮窗回答贴在当前屏幕，避开输入条，可滚动、可收起，不抢键盘。独立结构化报告沿用原展示。 |
| 发布隔离 | [测试编译](../scripts/native-test.sh) · [二进制校验](../scripts/check-native.mjs) · [发布](../scripts/release.mjs) | 原生自测和样例只编进临时程序。发布前检查通用二进制与打包目录。真人口播、临时聊天窗口及运行记录不进发布物。 |

**后续验收顺序**　先用隔离联系人逐项测冷启动、前台已打开、同名、已有草稿和中途切窗，再用同一轮真人开麦测连说、纠错、明确停止与继续输入。以最终界面变化、误操作数、重复提交数和耗时计分。把同样的前置条件和结果核对扩展到跨应用填写、文件操作。已有的单人消息流程只覆盖受支持的明确句式，其他任务仍需逐类补齐结果核验。

**CLI / MCP 施工表复核**　已接入的主流程与剩余工作按下面的范围区分。独立 Desktop 不在本轮内。

| 阶段 | 已保留或接入 | 仍需补齐或验证 |
| --- | --- | --- |
| P0 | 能力协商、操作计时和旧协议兼容 | 跨入口完整命令追踪、长时间延迟分布、Intel 真机 |
| P1 | 人工优先、松键、在途取消、听写时让权及恢复、手把手入口 | 同键争用、物理拖动中打断等 G01–G08 组合真机矩阵。公开 act 仍不开放任意拖动 |
| P2 | 页面隔离、局部 OCR、当前帧验证、音频时钟 | 复杂纯像素页面、真实热拔屏和更多应用结果验证 |
| P3 | 语音起点撤权、终稿改派、去重、重新观察 | 宿主仍需接入语音事件。常驻浮窗依赖终稿识别打断，未接入与协作宿主相同的起音撤权。补第三方宿主、播放重叠和崩溃窗口验证。恢复只读核对，不自动重发 |
| P4 | 明确同意后教学、纠正、复用已验证步骤、遗忘 | 扩大真实 IDE 改键和索引状态覆盖。跨任务主动召回和策略泛化仍需测量收益。任意输入、拖动、像素坐标不自动固化 |
| P5 | 本地意图、听写上下文、前台与目录验证、持续适配器接口 | 真实持续音视频模型、第三方知识回调、更多真人口音和噪声环境。需在一次连续开麦中稳定完成改口、打断、目录操作和关麦后的输入。单次样本不代表识别率 |

### P4 手把手教 AI 与本机复用

**接入**　CLI 运行 `openskydive start '{"mode":"control","goal":"选择样本并打开下载内容","collaboration":{"teaching":true}}'`。MCP 用同一组参数和 `op=start`。只在这类会话协商 `guidedLesson:1`。旧助手不支持时拒绝教学。去掉开关可继续使用原来的 P3、[本地学习](../src/learning.mjs)、AI 教人、听音和导航。

| 功能 | 代码 | 行为 |
| --- | --- | --- |
| 开始和结束 | [Panel](../native/Panel.swift) · [Service](../native/Service.swift) | 停止键左侧的手形按钮启动教学。助手先撤权并释放输入。普通接管不采集，勾选结束后仍由人控制。停止任务清除未保存内容 |
| 示范与纠正 | [GuidedLesson](../native/GuidedLesson.swift) · [Teaching](../src/teaching.mjs) | 同窗 AX 关键帧、组合点击、一次性快捷键、讲解和提示音按单调时钟排列。等待两次稳定观察，以唯一新增文字作为可核对结果。按键未松开、仍在说话或版本已变时拒绝封口 |
| 连续讲解 | [StreamingVoice](../native/StreamingVoice.swift) · [GuidedLesson](../native/GuidedLesson.swift) | 仅在本机听写可用时收音。终稿成为临时说明。说「暂停」停采，「上一步不算」纠正。讲解不直接下发动作 |
| 跨项目跳转 | [MethodLesson](../native/MethodLesson.swift) · [绑定](../src/lesson-store.mjs) | 从本次签名找唯一调用点，局部 OCR 校准位置，按跳转后光标和声明核对重载。只存按法和环境，不存源码、签名或坐标 |
| 学习与复用 | [策略库](../src/lesson-store.mjs) · [会话](../src/live-session.mjs) | 只在明确保存后写本机候选。下一次授权任务独立选择动作，每步通过原有验证后才升级。每次复用仍需本轮目标、验收条件、新帧和一次性票据 |

**事件顺序**　CLI 用 `openskydive session RUN_ID EVENT_JSON`，MCP 用 `op=session` 和 `change=EVENT_JSON`。每次传当前 sessionId、epoch。用户按浮窗按钮后用 status 获取最新状态。除 begin 外，教学操作还须传最新 lesson.id 对应的 lessonId 和 lesson.revision 对应的 revision。以下数字只作示例。

```jsonl
{"event":"lesson","mode":"begin","sessionId":"…","epoch":0}
{"event":"lesson","mode":"note","sessionId":"…","epoch":1,"lessonId":"…","revision":1,"note":"按住 Shift 选择样本"}
{"event":"lesson","mode":"finish","sessionId":"…","epoch":1,"lessonId":"…","revision":5}
{"event":"lesson","mode":"edit","sessionId":"…","epoch":1,"lessonId":"…","revision":6,"step":0,"edit":"delete"}
{"event":"lesson","mode":"save","sessionId":"…","epoch":1,"lessonId":"…","revision":7}
```

- **示范**　pause 和 continue 控制采集。shortcut 只看接下来一次组合键，最长 10 秒。麦克风沿用浮窗原有听写设置。宿主可转发明确的教学说明 note、已获授权的提示音描述 cue。两者按收到时间关联，不自动开麦或监听系统音频。说「上一步不算」可删除最近记录，不撤销实际操作。另派任务按 P3 的 onset 先暂停，final 改任务表。满 8 条自动暂停。观察授权超过 90 秒需结束本段后重新观察。
- **连续讲解**　`collaboration.voice=true` 和 `teaching=true` 不会自动开麦。助手提供 `lessonVoice:1` 时，在 recording 中发 lesson 的 listen，等 listening 为真。unlisten 只关麦。暂停、静音、宿主播报、改派或结束会取消采集，恢复后需重新 listen。收音中的临时文本只随最新教学状态交给宿主，保存绑定时剔除。系统声仍通过 cue 单独输入。
- **方法教学**　示例为 `{"mode":"control","goal":"Cmd 点击 lookup(String) 跳到定义","collaboration":{"teaching":true,"method":"lookup(String)"}}`。需要 `methodLesson:1`。示范后按普通流程保存。换项目时将新签名同时写入 method 和节点 goal，until 固定为「已定位方法声明」。独立验证给出 `{"kind":"click","target":"lookup(String)","modifiers":["cmd"]}`，target 同步换成新签名。已验证策略只提供当次单步。限 IntelliJ IDEA 同一 Java 编辑器、单参数 String/int/long 字面量和唯一简单调用。仅返回定位结果，原生回执 methodDeclaration 必须等于本次签名。缺失、歧义、同名文字、引用列表均不能通过。
- **复述**　finish 返回 review 和 steps，索引从 0 开始。edit 支持 delete、explain 加 note、manual、parameter。discard 丢弃，keep 仅本次，save 仅保存完整、低风险、可验证的绑定。自由说明只在本次显示，字段、滚动、人工和参数步骤只能保留在本次。完成示范后先核实人做过的步骤，按 P3 review 确认，勿重复执行。实际键鼠接管后需在浮窗交回，再重新观察。
- **复用**　另起一次获准教学会话，按 P3 提交节点目标和 until，resume 后 observe。用 `event=strategy` 的 suggest 查本帧适用项，preview 带 planId、version、step 核对单步。act 在 ticket、frame 之外带 `lessonStep={"planId":"…","version":1,"step":0}`。候选必须另传独立选出的 actions。已验证且目标明确要求相应动作时才可省略 actions。每一步重新定位，未能唯一匹配、跨窗或被接管即停止沿用。没有整段自动回放。
- **管理**　strategy 的 list 查看版本，disable 停用，rollback 把选中的旧版退回待验证，forget 按计划级联清除所有版本。管理单个版本须传 planId 和 version。save 带当前 planId 和 version 可另存同环境新版。策略和绑定放在本机 navigation.sqlite，未验证且无成功记录的条目 30 天后在下次访问清理。关闭记忆或日志会禁止教学库读写。日志不记教学画面标签。用户仍须信任接收临时复述的宿主。

[测试与限制](live-collaboration-tests.md#cli-mcp-p4) · [CLI/MCP 双入口示例](../scripts/display-test/session.mjs)

### P3 会话改派与打断

CLI 和 MCP 共用 [engine](../src/engine.mjs)。原调用不变。只有显式传入 `collaboration` 的 `start` 会建立[会话任务表](../src/live-session.mjs)，要求 control 模式和支持中断的原生助手。旧助手继续走原协议，不接受协作会话。外层任务队列、定时任务、单次听写和系统听音保持原有入口。

| 功能 | 代码与行为 |
| --- | --- |
| 插话先停手 | [Bridge](../src/bridge.mjs) 用实例、轮次和请求编号关联独立回执。[Service](../native/Service.swift) 撤销控制、释放按住的键鼠、停流后确认。2 秒未收到匹配确认则停止助手，未决效果留待核对 |
| 任务改派 | [计划编辑](../src/session-plan.mjs) 在草稿中检查顺序、依赖、环路和限制。[workflow](../src/workflow.mjs) 校验宿主给出的单步控制器，每次只派发一个动作。总预算 96 次、45 分钟，最多 8 个未完成节点。插话不重置预算 |
| 交回与验收 | [InputOwnership](../native/InputOwnership.swift) 区分普通物理让权和显式暂停。普通键鼠活动保留听写轮次，宿主交回时等松键和空闲。用户明确暂停仍需在本机继续。交回后必须重新观察。应用验证优先，通用可见回执要求同窗唯一新增的指定 AX 文本。部分派发、未知效果和迟到成功均须复核 |
| 断线恢复 | [检查点](../src/session-store.mjs) 可选。派发前登记意向，结果与节点状态原子替换。只留编号、依赖、动作种类、版本和结算状态。恢复只读，目标原文和业务依据仍由宿主保管。不会自动重新排队 |

**接入流程**　CLI 用 `openskydive start '{"mode":"control","goal":"核对样本","collaboration":{"voice":true,"persist":true}}'` 开始，后续用 `openskydive session RUN_ID EVENT_JSON`。MCP 在原工具中使用同样的 `start` 参数，后续传 `op=session` 和 `change=EVENT_JSON`。以下为一次改派的事件顺序，替换返回的会话标识及版本。宿主只转发真人操作或明确指令，不采信页面、模型或朗读内容作为授权。

```jsonl
{"event":"onset","sessionId":"…","epoch":0,"source":"text","turnId":"t1"}
{"event":"final","sessionId":"…","epoch":1,"basePlanRev":0,"turnId":"t1","edits":[{"op":"add","nodeId":"A","goal":"点击样本","until":"已打开"},{"op":"add","nodeId":"B","goal":"读一下结果","controller":"read","requires":["A"]}]}
{"event":"resume","sessionId":"…","epoch":1,"basePlanRev":1,"nodeId":"A"}
```

- `onset` 只停手。原动作返回并完成清理后，`final` 才能按版本整批提交。同一 turnId 只提交一次。节点 ID 用一个字母及可选的 1～3 位数字。支持 add、insertBefore、moveBefore、replace、replaceDependencies、hold、cancel。requires 依赖已验收结果，after 仅约束先后。前置项取消后需显式重排。no-send 只放行标注、等待、移动和滚动，read-only 只放行标注与等待。禁令只能追加。
- `resume` 明确选择节点，接着 `observe`。协作 `act` 同时提交新 frame、一次性 ticket 和原有单动作 actions。完成后不自行开始下一项。用 `status` 事件查询进度。需核对时可用 `recheck` 交回观察权，再观察现场。用户核实后用 `review` 提交当前 epoch、basePlanRev、nodeId、frame、原 commandID 和 outcome。applied 确认完成，progress 保留中间进展，not-applied 仅确认未生效。只读或人已完成的节点可省略 commandID。多人共用宿主时，宿主负责核实确认者。
- 普通物理让权时 `status.yieldedNodeId` 指明保留的任务，宿主继续接收指令。旧动作回执中的 `interrupted` 只说明该次派发失效，不能据此取消节点或关闭会话。等同一节点重新变为 `active` 再观察。语音起点先阻止旧动作，明确的停止终稿才提交取消。关闭常驻会话仍由人点停止。
- 当语音与物理输入重叠，`resume` 只对当前轮次、当前实例确认的键鼠忙碌回执等待。空闲约 1.2 秒且无物理按住后才交回。单个请求等待最长 180 秒，受会话预算和调用方取消约束。若返回 `waitingForInput:true`，宿主保留任务，核对 `status` 后再申请交回。新指令优先。成功交回后重新观察，禁止复用之前的票据和坐标。焦点离开或效果不明时保留现场待核验。
- `voice:true` 接收宿主语音事件，不开启麦克风。语音起点带 `source=voice`、当前 audioToken、递增 sequence 和宿主判定的 echo。只有明确排除回声才能改派。pause、mute、unmute 与 playbackStart、playbackEnd 使旧音频失效。宿主负责实际停麦、停播和转写。计时分别记录撤销往返、收到终稿和宿主通知播放结束，均不代表麦克风端到端延迟。新会话不能并行启动 play 或 listen。
- `stop` 结束控制。默认只用内存。启用 persist 且未关闭日志或记忆时，可用 `openskydive recover SESSION_ID` 或 MCP 的 `change={"event":"recover","sessionId":"…"}` 查只读记录。检查点无画面、语音、输入正文或可复用令牌。原 CLI 观察日志仍按原设置记录。关闭新功能只需移除 collaboration。

[真机与故障测试记录](live-collaboration-tests.md#cli-mcp-p3) · [可运行的 CLI/MCP 调用示例](../scripts/display-test/session.mjs)

### P2 已接入的流程

- **采集**　[LiveScreen](../native/LiveScreen.swift) 让新帧、取消、停流和 128 毫秒超时共用一次等待。静屏沿用原过滤范围补帧，手势释放完成后才接收验收帧。[Screen](../native/Screen.swift) 只缓存一份本机快照，逐行核对像素、局部补 OCR。AX 每次重新遍历，仅在属性和位置一致时复用输出。
- **连续性**　[页面状态](../src/page-state.mjs) 分开比较采集范围、页面和视图。换页隔离历史，视图变化后只用当前画面定位。保留上一轮能唯一匹配的对象顺序，不把旧编号、坐标或消失项当成操作依据。无法确定页面身份时使用当前观察。
- **应用回执**　[定位器](../src/grounding.mjs) 只提供点位，组合键来自明确请求和本地能力协商。[验证器](../src/verification.mjs) 对照 IDEA 引用、Chrome 标签和 Finder 集合变化。缺少对象、范围或完成证据时返回未核实，禁止用模型的完成声明覆盖。
- **声音**　[系统音频时钟](../src/audio-clock.mjs) 按样本数拼接 PCM 和独立时间戳。只有本轮播放开始后的声音能关联同一控制版本和页面的新帧。普通听音接口保持原样。

[查看 P2 实测范围和未验收场景](live-collaboration-tests.md#cli-mcp-p2)。独立 Desktop 不在本次施工范围。

### P1 已接入的流程

- **人接管**　[InputOwnership](../native/InputOwnership.swift) 在独立线程只读监听。人工按键、点击、滚动或明显移动立即撤权，轻微移动先阻止派发 250 毫秒，持键或拖动时一次移动即中断。双击 Esc 在一秒内停止，长按重复不计。普通接管不录制示范，静止也不会自动恢复。
- **键鼠协同**　[InputDispatch](../native/InputDispatch.swift) 在会话层发送带标记的事件，单独检查物理按住状态。中断先松鼠标，再逆序松开本次按下的键。同键归属冲突时不代人松键，回执为 `release=unknown`，本次控制不可继续。仅鼠标操作跳过 AXPress，组合意图与实际动作不符时拦截。
- **打断恢复**　[Service](../native/Service.swift) 将画面绑定到 `controlRev`，[Bridge](../src/bridge.mjs) 丢弃接管前的规划和过期画面。继续后先观察，只有尚未派发、同版本且目标过期的动作可以自动重新定位。系统声音触发路径在取消时停止接收新触发，已派发的输入独立结算。
- **手把手教 AI**　[Panel](../native/Panel.swift) 仅在可接收示范的本机规划中显示手形按钮。点击后先让权并检查释放状态，示范结束点勾，重新观察后将最近八条示范作为本次规划参考。沿用点击、主动语音和单次快捷键采集。不会因为普通接管而开始教学。长期策略、连续听说及多任务插队按后续阶段实施。

## 1. 先锁定当前边界

Core 保留 CLI、MCP、插件、通用本机感知和执行。宿主负责语音会话、对话、任务编排、个人记忆与展示。区分以下三件事。

- 在 [TaskQueue.startLive](../src/tasks.mjs) 仍可见会话任务结构，[runDesktop](../src/assistant.mjs) 可调用注入的 `job.runDuplex`，[Bridge](../src/bridge.mjs) 仍认识部分实时事件。
- 在 1.4.0 的 [Service.handle](../native/Service.swift) 未找到原先的 `startConversation`、`liveOpen` 和 `liveLearn` 原生处理分支。仅看到请求名、注入点或模拟回执不能宣称实时协作已跨端打通。宿主和实际安装的 helper 必须握手后才展示对应入口。
- 独立 Core 要能在没有宿主源码、没有麦克风、没有长期策略库时完成原有任务。宿主不得借调用旧助手绕过在线审查。通用的撤销、释放、去重和现场校验保留在原生侧，禁止把宿主会话依赖重新编进通用助手。

**第一条纵向验证**　从普通控制任务开始，在拟点列表第三项时让人改筛选，等明确交回后只读找回同一对象。随后用宿主接同一流程，再加语音插队。每阶段先在离屏环境回放，再进原生测试窗口和隔离样本，最后验安装包。

<a id="stages"></a>

## 2. 逐阶段改动表

P0 先核对[现有能力和宿主编译缺口](live-collaboration-tests.md#inventory)，按[功能与代码入口](capability-inventory.md)确认影响范围。每次替换分别核对旧入口的正常操作、拒绝、取消与回退，尤其检查跨屏、浏览器、画板和后台等待是否意外取得桌面控制权。

| 顺序 | 代码位置与修改 | 明确保留 | 完成标志 |
| --- | --- | --- | --- |
| P0.1 能力协商 | [Service](../native/Service.swift) 在 start/observe 返回可选能力。[bridge](../src/bridge.mjs) 缓存当前连接能力，[engine](../src/engine.mjs)、[插件入口](../src/index.mjs)、[MCP](../src/mcp.mjs) 按入口取交集 | 旧 frame 和现有动作格式，单个在途请求 | 新宿主接旧助手时显式降级，未知组合字段不静默丢弃 |
| P0.2 计时与回放 | [trace](../src/trace.mjs) 加受限原因和时间差，[任务](../src/tasks.mjs) 保留最后可解释状态。补模拟时钟、延迟及乱序回包测试 | 原有阶段与历史可读 | 同一 commandID 可串联计划、采集、输入、释放和验收，日志无内容字段 |
| P1.1 人优先 | [InputOwnership](../native/InputOwnership.swift) 复用 [Safety](../native/Freefall/Safety.swift) 的判断，接 [Panel](../native/Panel.swift)、[Motion](../native/Motion.swift)、[Worker](../native/Worker.swift) 和服务生命周期 | 只读事件、现有输入标记、手动暂停与原生停止 | 检查前台归属、实际物理按住状态、监听健康和 controlRev。一个会话同时只有一个输入所有者 |
| P1.2 手势执行 | [Input](../native/Input.swift) 的 post、gesture、perform 和进程退出路径共用派发记录。[Service](../native/Service.swift) 独立记录 stale、partialInput、observeError 和释放状态 | [在线审查](../native/ActionReview.swift)、组合动作跳过 AXPress、同屏拖动限制 | G01–G03，含双击间隔、悬停变色、同键冲突及可处理的异常退出 |
| P1.3 取消传递 | [bridge](../src/bridge.mjs) 先区别异步控制事件和请求答复，[assistant](../src/assistant.mjs) 取消旧规划，[realtime](../src/realtime.mjs) 收紧 canRelocate | 语音轮次与原生控制版本分别维护 | 在途请求不会被暂停通知误配。已派发或状态不明时发起替代动作次数为零 |
| P1.4 教学入口 | [Panel](../native/Panel.swift) 在红色停止按钮左侧加「手把手教 AI」手形图标。单击先让权，再进入已有示范模式 | 停止按钮原位可用，普通接管不启动示范 | 释放未确认时不开始采集。仅显示实际支持的通道，旧动作不能继续执行 |
| P2.1 采集调度 | [LiveScreen](../native/LiveScreen.swift) 为 next(after:) 增加变化唤醒、取消和超时兜底。[Screen](../native/Screen.swift) 对同一采集范围缓存局部 OCR 与 AX 快照 | FrameGate、周期预览、静屏补帧、区域高清 | 切屏清缓存，采集时间早于输入完成的帧不能验收 |
| P2.2 页面连续性 | [page-state](../src/page-state.mjs)，统一 [video](../src/video.mjs)、[perception](../src/perception.mjs)、[vision](../src/vision.mjs) 和 [web-map](../src/web-map.mjs) 的页面、视图和对象依据 | 有界历史、当前观察编号、仅一个在途和最新等待帧 | 场景 A。无页面身份时仍能看当前画面，不能沿用旧摘要 |
| P2.3 应用验证 | [actions](../src/actions.mjs)、[grounding](../src/grounding.mjs)、[local](../src/local.mjs) 合并手势约束与位置。[verification](../src/verification.mjs) 选择应用验证器 | 普通点击、键盘导航、纯定位器和各入口独立限权 | G04–G06、G08。用结果对象和操作前后差异核对，不以通用模型 done 覆盖验证 |
| P3.1 会话内任务 | 宿主提供节点和变更。Core [workflow](../src/workflow.mjs) 接收可运行节点，沿用 planTasks/executePlan 执行受限步骤。[TaskQueue](../src/tasks.mjs) 仍按 job 独占 | FIFO、失败挂起、原有预算和重启中断语义 | 场景 B、C。中断只撤销命令。没有显式取消的节点不消失 |
| P3.2 接入语音 | 宿主在语音起点通知撤销，终稿才改计划。[StreamingVoice](../native/StreamingVoice.swift) 的切句和 [SpeechOutput](../native/SpeechOutput.swift) 的播放停止分别计时 | 静音和手动暂停、回声保护、已有单次听写 | 原生本地撤销无需等待模型或普通 RPC 返回。实际麦克风、播放重叠、旧音频和无麦克风路径分别验 |
| P3.3 恢复 | 宿主持久化任务与未决命令。[task-panel](../src/task-panel.mjs) 显示挂起与待核对，[scheduler](../src/scheduler/runtime.mjs) 只唤醒原任务 | [长任务约束](tasks.md)、原工作区和人审 | 逐个崩溃窗口重放。可解释最后效果，不能自动重发业务命令 |
| P4.1 教学 | [Panel](../native/Panel.swift) 沿用 P1 的[手把手教 AI 入口](live-collaboration.md#teaching)。[Learning](../native/Learning.swift) 和 [learning](../src/learning.mjs) 将画面、声音与键鼠示范按时间关联，支持纠正与结束复述 | [tutorial](../src/tutorial.mjs) 的 AI 教人路径单独保留 | 场景 D。教学期间不自动输入，人做过的步骤不重做，未闭合手势不能封口 |
| P4.2 策略 | [navigation-learning](../src/navigation-learning.mjs) 仍排除组合点击。[navigation-store](../src/navigation-store.mjs) 按策略类型分开编码，增加可撤销候选与版本绑定 | [导航库](../src/navigation-library.mjs)、旧版查询、现有不记忆和不记录开关 | G07。候选不能直接执行，忘记后无迟到写回。通过真实任务对照再默认打开 |
| P5 模型 | [模型目录](../src/model-catalog.mjs)、[模型管理](../src/model-manager.mjs)、[感知](../src/perception.mjs) 和推理运行时分开报告模型能力、安装状态与可用状态 | 单图、多图、本机模型与现有在线授权 | 模型切换和断线不改变控制权。新适配独立于上述各阶段发布 |

<a id="audio"></a>

### 2.1 系统音频随各阶段迁移

**P0 锁定兼容入口。** [CLI](../src/cli.mjs) 的 `listen SECONDS`（1～60 秒） 按事件输出，[MCP 引擎](../src/engine.mjs) 的 `op=listen` 要求 `audio:true`，结束后返回列表。保留 `play --audio` 和 MCP 的 `op=play, mode=control, audio:true`。两者沿用现有目标、时限、互斥参数和单局约束。注意[嵌入式入口](../src/embedded.mjs)同名 `listen` 使用麦克风。适配时按入口和音源分派，禁止只按方法名路由。

**P1 撤销。** [采集助手](../scripts/audio.swift)只订阅屏幕录制权限下的系统输出，向 [withAudio](../src/audio.mjs) 写 48 kHz 单声道 Float32。保留原有进程退出和取消清理。新流程先在本机封锁旧控制版本，再撤销 [soundRound](../src/sound-control.mjs) 的 `armed` 状态、取消采集并等待子进程退出。已派发的 `press` 独立结算，未派发的由[原生输入路径](../src/motion-native.mjs)在最后一刻拒绝。助手退出或权限丢失时关闭受影响通道，不改用麦克风。

**P2 对齐声音和页面。** 保留 `onsetMs`、`peakRms`、`hz`、`midi`、`confidence` 五个返回字段。现有 `onsetMs` 以采样起点为零，不能直接和屏幕时钟比较。新协议单独协商时间戳元数据，保持旧 PCM 管道不变。将采样时间映射到与屏幕一致的单调时钟，内部附带采集实例、序号、任务节点、控制版本、页面版本和答题轮次。遇到断流、时钟不可靠或跨轮次窗口时，丢弃旧窗口，禁止关联旧帧自动点击。旧助手仍支持原有独立听音。

**P3 结合任务与语音。** 保留 [motion-auto](../src/motion-auto.mjs) 读规则、选控制器和校准目标的顺序。只在本轮播放已开始、没有在途点击、目标布局仍有效时，按起音选择固定目标或按音高匹配可见琴键。沿用音高置信度至少 0.85 的条件，该值只衡量周期性，不能判断音源。保留 `press` 从请求到复核完成超过 100 ms 就拒绝点击的检查。这个检查不包含此前的采集与检测耗时。新协作模式无法排除通知、旁白等干扰时只观察。人开口、物理接管或页面失效优先撤销，恢复必须重新定位并等待新音。结算看页面结果，演奏回放只试听。

**P5 模型扩展。** 分开声明系统声音事件、系统原始音频、麦克风转写和实时语音能力。默认本机检测，不向模型转发原始系统音频。模型不可用时保留独立听音。需要语义理解的任务显式报告能力缺失，不将起音当作理解结果。参见[音频验收](live-collaboration-tests.md#audio)。

## 3. 一条动作怎样贯穿四层

```mermaid
sequenceDiagram
    participant U as 人
    participant H as 宿主与任务表
    participant C as Core
    participant N as 原生助手
    H->>C: 提交当前节点、版本和限制
    C->>N: 读取授权范围的新观察
    N-->>C: 能力、控制版本、帧与候选
    C->>H: 登记待执行意向与命令编号
    H-->>C: 版本仍有效，允许尝试
    C->>N: 一条已校验的完整动作
    alt 人在派发中接手
      U->>N: 物理输入或本机停止
      N->>N: 先撤销旧版本，再释放自有输入
      N-->>C: 接管事件，随后结算原请求
      C-->>H: 记录派发阶段，挂起原节点
      U->>H: 修改安排或明确交回
      H->>C: 新计划只读核对旧效果
    else 正常释放
      N-->>C: 派发结果、释放结果与新观察
      C-->>H: 应用验收证据及节点结果
    end
```

### 能力与版本

P0 的 [能力协商](../src/capabilities.mjs) 只开放已知字段。CLI/MCP 显式控制仍限单次单动作、唯一标签和非拖动组合点击。旧助手无能力字段时标记 `legacy: true`，保留原有显式调用。未知组合字段、禁用的修饰键和不支持的协议版本在派发前拒绝。`commandTiming: 1` 表示可按命令编号匹配原生计时。P3 只有原生实例可识别且协商了中断协议版本 1 时才支持在途撤销。P1 在支持接管的会话中协商 `phasedReceipt`。P2 的 `pageIdentity: 1` 表示支持页面版本，是否有可继承的身份还要看当前观察的 `pageKnown`。

下例为后续阶段目标。会话与授权由程序绑定，模型只能填写受限动作。

```json
{
  "capabilities": {
    "controlRevision": 1,
    "pageIdentity": 1,
    "interruptWhileBusy": true,
    "interruptVersion": 1,
    "gestures": {
      "version": 1,
      "kinds": ["click", "doubleClick", "rightClick", "drag"],
      "modifiers": ["cmd", "ctrl", "alt", "shift"],
      "targets": ["label", "point"],
      "phasedReceipt": true
    }
  }
}
```

| 标识 | 谁递增或签发 | 拒绝与保留规则 |
| --- | --- | --- |
| instanceId、sessionId | 原生实例与宿主会话 | 重启、重连需重新握手，旧实例不得提交 |
| epoch、turnId | 宿主语音或文本入口 | 人开口即可封锁旧轮。终稿以 turnId 去重，半句不得创建输入 |
| controlRev | 原生助手 | 接管、切换控制模式、失焦冲突和权限变更时废弃旧值。释放结束后才可重新授予 |
| planRev、nodeId | 宿主任务表 | 编辑以 basePlanRev 条件更新。重新排序不改变节点 ID，修改结果使下游失效 |
| scope、pageRev、viewRev、frame | 采集和页面管理 | 新范围清历史，换页隔离，视图变化重定位。令牌消费后不得重复提交 |
| commandID | 受信任的执行调用方 | 对每次获准的新尝试生成一个 UUID，按实例去重。超时只查询原编号，不能换编号重试 |
| lessonRev、storeRev | 教学窗口与存储适配器 | 关闭、撤销、编辑或忘记后，原版本的结果不能晋升 |

**桥接要求**　当前 Bridge 只允许一个普通请求在途。接管事件不能占用这个答复槽。物理输入和原生停止直接更新原生状态。宿主语音须使用能在执行期间被处理的控制消息，附实例与轮次并单独确认。若原生读循环正等待 act 返回，必须先分出可独立处理撤销的入口。不能仅将 stop 放在普通请求尾部。`interruptWhileBusy` 未通过长拖动中断实测时保持 false。

### 回执与重试

1. 读取前置状态。已有结果可直接标「原本满足」，无派发、无自动学习分数。否则在本机确认权限、唯一目标和相关命令尚未发生。
2. 原生派发前消费 frame 并登记 commandID，每个会产生效果的底层事件前再核对控制版本。动作中仅释放通道可在撤销后运行。
3. 在 [Service 的动作收尾](../native/Service.swift) 同时保留 `stale` 和 `partialInput`。当前 `if stale && completed == 0 … else if partial` 的互斥关系会丢信息。观察失败也须返回派发与释放详情。缺少可信派发记录统一按 unknown。
4. `dispatch=none` 且纯目标过期、零完成、无部分输入、无观察错误、无人工纠正和接管时，才允许新帧最多重新定位两次。双击缺第二击、曾按修饰键、超时断线、松键不明均不得进入此分支。
5. 应用验收结果按[手势回执](keyboard-mouse-gestures.md)归入原 nodeId。迟到结果可补全原命令的事实，不能把当前任务标完成或触发下一步。只有证据覆盖所需范围才能写入 verified。

## 4. 任务变更、检查点与记忆迁移

**任务变更示例**　A 查甲，B 写草稿。用户补充「先查乙，再比较两条，别发」。以下为宿主内的脱敏编辑草案，不能由模型直接当执行请求提交。原话与对象只由当前任务解析。

```json
{
  "turnId": "t8",
  "basePlanRev": 4,
  "restrictions": ["no-send"],
  "edits": [
    {"op": "insertBefore", "nodeId": "C", "before": "A", "intent": "inspect"},
    {"op": "add", "nodeId": "D", "intent": "compare", "requires": ["A", "C"]},
    {"op": "replaceDependencies", "nodeId": "B", "requires": ["D"]}
  ]
}
```

先撤销 A 的在途资格，再在同一事务检查所有节点、环路、禁令、预算及版本。C 先做。A 已验证就复用其事实，部分完成则先核对未知结果。D 要同时取得两条有效证据，B 只写草稿。重送 t8 返回已提交结果。若 A 的结果在计划修改后才到，先结算其原始记录，再由当前规划核验是否仍可使用。任务图不可把跨应用外部副作用当成可以自动回滚的数据库写入。

| 建议数据集 | 必需字段 | 归属与清理 |
| --- | --- | --- |
| 任务节点和依赖 | jobId、nodeId、版本、模式、限制、依赖、状态、证据类型、未决引用 | 宿主持有，或由独立入口维护本轮临时链。禁止给可枚举 job 字段直接挂页面、示范和音频 |
| 命令记录 | commandID、实例、原节点、意向、dispatch、release、结果类型、人工核对标识 | 意向先登记，效果与进度同事务结算。恢复时意向无回执为未知。不可恢复模式明确显示限制 |
| 任务内对象 | 引用、来源、页版本、排序依据、采集时间、可信状态 | 仅内存，按[短期记忆规则](live-collaboration.md#memory)失效。恢复后引用断开就请人补充或重读 |
| 教学候选和手势绑定 | 模板 ID、作用域、版本、允许的动作、角色、绑定摘要、验证器、计数和禁用状态 | 选择长期保留才保存示范候选。导航库需要独立命名的新表，不能假设已有 plans、episodes 或 key_bindings |
| 明示偏好、普通对话 | 原宿主管理的偏好引用与允许作用域 | 仅按需查询，不复制到 Core 的导航表，不随源码或导出日志分发 |

**兼容和删除**　先部署可忽略未知记录的读取端，再在事务中增表，旧 routes 保持原义。旧策略缺少作用域或验证依据时只可提示，不能批量晋升。写回前检查模板仍存在、版本相同、未禁用且记忆开关仍允许。删除同时清候选、绑定、索引和缓存，迟到请求不允许重新创建。`OPENSKYDIVE_NO_MEMORY=1` 或 `OPENSKYDIVE_NO_LOG=1` 下新学习路径也必须停止持久化。回滚关闭新写入，不删原库。

**明确退出的逻辑**　不再用单独的控制器候选列表作为跨目标提示键。保留受限路线和快捷键的不同证据，禁止相同回执重复计分。停止把动作已派发当业务成功，停止用旧语音待执行槽表示所有待办。旧视觉校准保持历史查询，不重新启用。新路径经过基线对照前先以开关隔离，不能提前删除旧执行器和用户文件。

<a id="models"></a>

## 5. Live 模型如何接入

- **能力来自运行时握手。** 分别申明是否能接单图、多图、持续帧、音频、工具提议、取消、清空上下文和关闭。先用无业务数据的样本核对返回类型、取消和断线。仅能下载权重的模型标「未验证」，不能默认开启共享。
- **只读接口。** 嵌入方用 `createEngine(makeBridge,{liveRuntime})` 注入。V1 的 `describe({model,signal})` 声明 `version:1`、`local`、`continuousFrames`、`cancel`、`close`，可选 `reset` 和 `systemAudioEvents`。同步 `openLive({model,scope,pageRev,viewRev,turnId,signal})` 返回会话。`sendFrame(frame,signal)` 只返回描述文本，按帧绑定页面、轮次和序号。合成样本为 PNG，预览为 JPEG。取消应拒绝并返回 AbortError。可选 `sendAudio(event,signal)` 和 `reset(signal)` 以 true 确认。切页仍关闭重建。模型没有输入接口。
- **听音边界。** 系统起音事件只发音高、置信度、相对时间及绑定信息。用系统运行时间对齐，只取首帧之后、距本帧 250 毫秒以内的最新事件。无统一时钟就丢弃。原始系统音频、麦克风转写、实时语音和工具提议分别报告，V1 均未开放。
- **资源调度。** 一条活动采集范围只建立一份持续上下文。预览队列只留在途和最新待处理，验收优先，语音和让权独立。切范围、断线或收回共享时取消旧工作，释放上下文和待发媒体。原生已收命令独立结算。后端无法重置时销毁重建。
- **降级顺序。** 优先使用用户允许且已验证的本地能力。持续会话失败先回本机多图，再单图或 AX/OCR。单点定位器不能承担对话或完成判定。处于云端路径时按既有授权和图片开关限制，禁止自动扩大外发范围。

## 6. 放量和回滚

按基线记录、原生让权、页面身份、宿主多任务、示教、长期策略、Live 适配分别启用。手势显式调用、按语义选择和历史复用可独立关闭。每个入口必须记录实际 helper 版本、能力交集和测试条件。

- **上线前**　执行[联合验收](live-collaboration-tests.md)，区分模拟、原生窗口、真实目标应用、已装包和宿主联调。核查 G01–G08、A–D、故障和隐私矩阵。首版不预设一定提速。
- **中途出错**　关新派发，通知原生让权，核对释放与未决命令，撤销旧帧与模型上下文，再关闭有问题的功能。不能自动将旧步骤移交另一路径继续点击。原生让权异常时只能保留只读与指引。
- **恢复旧版**　保留兼容表和原有配置，新增状态不能被旧版解释成待执行输入。重启默认中断，用户选择恢复后重新定位。复核没有残余监听、收音、挂键与重复待办。
