# 实时协作重构清单

设计评审稿 · 对照 Core 1.4.0 `e2a8177` · [总设计](live-collaboration.md) · [手势协议](keyboard-mouse-gestures.md) · [验收场景](live-collaboration-tests.md) · [代码依据](references/README.md)

本页负责回答「在哪改、接口怎么接、先后顺序、怎样退回」。交互行为看总设计，组合动作字段与手势阶段看专项规范。以下新文件名、消息字段、检查点结构和开关都是提案。没有在生产中启用。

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
| P1.1 人优先 | 拟新增 `native/InputOwnership.swift` 复用 [Safety](../native/Freefall/Safety.swift) 的判断，接 [Panel](../native/Panel.swift)、[Motion](../native/Motion.swift)、[Worker](../native/Worker.swift) 和服务生命周期 | 只读事件、现有输入标记、手动暂停与原生停止 | 检查前台归属、实际物理按住状态、监听健康和 controlRev。一个会话同时只有一个输入所有者 |
| P1.2 手势执行 | [Input](../native/Input.swift) 的 post、gesture、perform 和进程退出路径共用派发记录。[Service](../native/Service.swift) 独立记录 stale、partialInput、observeError 和释放状态 | [在线审查](../native/ActionReview.swift)、组合动作跳过 AXPress、同屏拖动限制 | G01–G03，含双击间隔、悬停变色、同键冲突及可处理的异常退出 |
| P1.3 取消传递 | [bridge](../src/bridge.mjs) 先区别异步控制事件和请求答复，[assistant](../src/assistant.mjs) 取消旧规划，[realtime](../src/realtime.mjs) 收紧 canRelocate | 语音轮次与原生控制版本分别维护 | 在途请求不会被暂停通知误配。已派发或状态不明时发起替代动作次数为零 |
| P1.4 教学入口 | [Panel](../native/Panel.swift) 在红色停止按钮左侧加「手把手教 AI」手形图标。单击先让权，再进入已有示范模式 | 停止按钮原位可用，普通接管不启动示范 | 释放未确认时不开始采集。仅显示实际支持的通道，旧动作不能继续执行 |
| P2.1 采集调度 | [LiveScreen](../native/LiveScreen.swift) 为 next(after:) 增加变化唤醒、取消和超时兜底。[Screen](../native/Screen.swift) 对同一采集范围缓存局部 OCR 与 AX 快照 | FrameGate、周期预览、静屏补帧、区域高清 | 切屏清缓存，采集时间早于输入完成的帧不能验收 |
| P2.2 页面连续性 | 拟新增 `src/page-state.mjs`，统一 [video](../src/video.mjs)、[perception](../src/perception.mjs)、[vision](../src/vision.mjs) 和 [web-map](../src/web-map.mjs) 的页面、视图和对象依据 | 有界历史、当前观察编号、仅一个在途和最新等待帧 | 场景 A。无页面身份时仍能看当前画面，不能沿用旧摘要 |
| P2.3 应用验证 | [actions](../src/actions.mjs)、[grounding](../src/grounding.mjs)、[local](../src/local.mjs) 合并手势约束与位置。拟新增 `src/verification.mjs` 选择应用验证器 | 普通点击、键盘导航、纯定位器和各入口独立限权 | G04–G06、G08。用结果对象和操作前后差异核对，不以通用模型 done 覆盖验证 |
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

拟议响应扩展如下。数值只用于展示结构。新字段先在内部桥试验，不直接作为已发布 CLI 参数。公开动作仍遵守各入口约束。会话与授权由程序绑定，模型只能填写受限动作。

```json
{
  "capabilities": {
    "controlRevision": 1,
    "pageIdentity": 1,
    "interruptWhileBusy": true,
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
- **接口先做只读。** 沿用 [Perception](../src/perception.mjs) 的 `openLive({model,signal})`、`sendFrame`、`close`。将 scope、页版本和轮次与请求绑定。当前回调是描述文本，未来的结构化观察和音频事件需协商新版本。工具回调先进入宿主的意图与权限校验，模型从不持有输入 API。
- **资源调度。** 一条活动采集范围只建立一份持续上下文。预览队列只留在途和最新待处理，验收优先，语音和让权独立。切范围、断线或收回共享时取消旧工作，释放上下文和待发媒体。原生已收命令独立结算。后端无法重置时销毁重建。
- **降级顺序。** 优先使用用户允许且已验证的本地能力。持续会话失败先回本机多图，再单图或 AX/OCR。单点定位器不能承担对话或完成判定。处于云端路径时按既有授权和图片开关限制，禁止自动扩大外发范围。

## 6. 放量和回滚

按基线记录、原生让权、页面身份、宿主多任务、示教、长期策略、Live 适配分别启用。手势显式调用、按语义选择和历史复用可独立关闭。每个入口必须记录实际 helper 版本、能力交集和测试条件。

- **上线前**　执行[联合验收](live-collaboration-tests.md)，区分模拟、原生窗口、真实目标应用、已装包和宿主联调。核查 G01–G08、A–D、故障和隐私矩阵。首版不预设一定提速。
- **中途出错**　关新派发，通知原生让权，核对释放与未决命令，撤销旧帧与模型上下文，再关闭有问题的功能。不能自动将旧步骤移交另一路径继续点击。原生让权异常时只能保留只读与指引。
- **恢复旧版**　保留兼容表和原有配置，新增状态不能被旧版解释成待执行输入。重启默认中断，用户选择恢复后重新定位。复核没有残余监听、收音、挂键与重复待办。
