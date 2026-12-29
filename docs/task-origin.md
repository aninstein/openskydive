# 任务来源由调用模型必填

**插件接入设计 · 部分实现**　配套[悬浮窗复杂任务交回来源 Agent](complex-task-handoff.md)。参数校验、安装配置、已接通的 CLI 入口和实际限制见 [V3 实施记录](live-v3-status.md)。以下仍包含跨进程来源登记等未完项。

**模型通过插件下发新任务时，必须明确传入 `sourceAgent`。** 安装时告诉模型怎么填，调用时由插件检查。OpenSkydive 不从环境变量、进程、MCP 客户端名、界面、用户原文或历史任务推断来源。安装配置也不能代填。

**[V3 适用范围](live-refactor-v3.md#self-codex)。** 此字段声明谁下发任务，不能证明调用方身份，更不能授予读写或共享权限。直接操作 Codex 时 Codex 是目标，来源可以是其他宿主或独立浮窗。只有主动委派分析才要求独立验证回调绑定。用户明确退出助手、停止或紧急中断不应被来源必填规则阻塞。

## 1. 给调用模型看的说明

安装插件后，在 Skill 的「桌面操作」开头和工具描述首段都放这段说明，保证没有先读 Skill 的模型也能看到。

> **必填参数 `sourceAgent`**　每次通过插件向 OpenSkydive 下发新任务时，请主动传入你所在的宿主 Agent 标识。Codex 填 `codex`，DSH 填 `dsh`，TRAE 填 `trae`，Claude Code 填 `claude-code`。填写宿主名称，不能填写底层模型名、用户姓名或业务 Skill 名。不要省略，不要填 `unknown`。如果调用提示缺少该字段，补齐原请求后重试，不要换用普通 CLI 绕过校验。

例如 Codex 发起任务时，模型应构造如下工具参数。DSH 或 TRAE 发起相同任务时，由各自的大模型把 `sourceAgent` 改为自己的标识。

```json
{
  "op": "start",
  "sourceAgent": "codex",
  "goal": "打开订单列表",
  "mode": "guide"
}
```

若通过插件提供的命令行入口下发任务，模型显式执行 `openskydive start --from-agent codex '{"goal":"打开订单列表","mode":"guide"}'`。选项 `--from-agent` 映射到同一个 `sourceAgent`。只启动运行态时用 `openskydive float --from-agent codex`。不要求模型提供会话 ID、项目路径或其他系统信息。

## 2. 哪些调用必须传

| 入口 | 必填规则 | 缺少时 |
| --- | --- | --- |
| 插件安装的 MCP、DSH 原生工具、插件包内的 CLI 启动器 | 模型新建任务或拉起任务运行态必须传 | 在创建任务前退回补参，不能继续执行 |
| 已创建任务的观察、操作、暂停、停止及状态查询 | 继承原任务的来源，无需重复填写 | 可以继续或停止，后续请求不能改变原任务来源 |
| 用户直接运行独立 CLI、手动打开浮窗、手动输入 DSH `/sky` | 可选，保留现有调用方式 | 来源记为未知，普通任务照常运行，仅需委派时才提示选择宿主 |
| 未升级的旧版通用 MCP 配置 | 兼容旧调用，安装器升级时明确提示启用必填规则 | 不推断、不补填，未升级前不能承诺有可用来源 |

**按调用入口决定是否强制。** 同一台电脑安装过插件，仍可以独立使用普通 CLI。只把 Skill 文件复制到项目、随后直接运行全局 CLI 时，只有提示能约束模型。需要强制校验的插件应走专用工具或包内启动器。

### 安装时接到哪里

1. **项目安装**　在 [install.mjs](../src/install.mjs) 生成的 MCP 启动参数末尾追加 `--require-source-agent`。例如 `openskydive mcp --require-source-agent`。它只开启必填校验，不携带宿主名。同步安装含上述提示的 [SKILL.md](../skills/openskydive/SKILL.md)。安装结果和 dry-run 显示「插件下发任务必须由模型提供 sourceAgent」。
2. **市场插件**　在 [release.mjs](../scripts/release.mjs) 的 Codex、TRAE、Claude Code 包中发布相同的必填说明。包内启动器固定使用插件模式，避免模型省略开关就能绕过。MCP 和直接发任务共用校验逻辑。已有自定义配置只提示需要更新的参数，不能静默覆盖。
3. **DSH 原生插件**　在 [index.mjs](../src/index.mjs) 的运行时 Skill 和工具描述中加入同一提示。[dsh.mjs](../src/dsh.mjs) 在 `adaptTool.execute` 分出 `native.execute` 和 `engine.call` 之前强制校验。即使原生插件知道自己运行在 DSH 中，也必须先收到模型传入的 `sourceAgent: "dsh"`。DSH 的 MCP patch 走第一条。
4. **已有的固定格式指令**　同步检查工具描述中的 `op=assist only` 等提示，明确允许并要求来源字段，不能一边要求模型只传 op，一边又要求它传来源。原有业务授权和字段限制保持不变。

## 3. 工具定义与运行时怎样保证必填

[engine.mjs](../src/engine.mjs) 的 `openskydive` 工具同时提供新建任务、查询和停止。插件对外暴露的 schema 应在新任务分支声明 `required`。以下是合并到原工具定义的示例片段，保留原有业务参数。宿主列表由支持的接入方清单生成，不设置默认值。

```json
{
  "properties": {
    "sourceAgent": {
      "type": "string",
      "enum": ["codex", "dsh", "trae", "claude-code", "opencode"],
      "description": "新建任务必填。请主动填写当前宿主 Agent 的标识。"
    }
  },
  "allOf": [
    {
      "if": {
        "properties": {"op": {"enum": ["start", "local", "vision", "assistant", "assist", "motion", "play"]}},
        "required": ["op"]
      },
      "then": {"required": ["sourceAgent"]}
    }
  ]
}
```

上述片段只演示按 op 判定的分支。完整工具定义和服务端共用一份「新建任务」规则，覆盖首次 `web` 带 URL、`task` 创建等待或计划、独立 `openskydive_task` 的创建命令，以及包内 CLI 的 `workflow` 和 `float`。查询、预览和已有任务控制不建新来源。宿主不支持条件 schema 时，工具描述仍标明必填，服务端照常拒绝缺参。

**服务端必须独立校验。** 在 [mcp.mjs](../src/mcp.mjs) 的 `tools/call`、DSH 工具入口和 [cli.mjs](../src/cli.mjs) 的插件调用分派前统一执行以下逻辑。校验发生在启动浮窗、创建后台任务、进入队列或读屏之前。

```text
若请求是停止、紧急中断或用户明确要求退出本实例，走相应控制路径并核验请求权限
若是新任务且插件要求必填，缺失、null、空串或纯空白均返回 SOURCE_AGENT_REQUIRED
若显式提供了不支持的宿主、占位值或错误类型，返回 SOURCE_AGENT_INVALID
若专用宿主有限定且声明不符，返回 SOURCE_AGENT_MISMATCH，禁止自动纠正
若是已有任务，沿用已记录来源，拒绝通过后续调用改绑
若是新任务，登记来源并把剥离来源字段后的业务请求交给原执行器
```

例如模型漏传时，MCP 返回 `isError: true` 并附以下错误信息，插件命令行返回非零退出码。禁止把这次请求当作已执行再补记来源。

```json
{
  "code": "SOURCE_AGENT_REQUIRED",
  "field": "sourceAgent",
  "message": "请在原请求中填写你所在的宿主 Agent，例如 Codex 填 codex，然后重新调用。",
  "taskCreated": false
}
```

**任务记录。** OpenSkydive 生成本机 `taskId`、`originId` 和下发时间，保存模型声明的 `sourceAgent` 及调用入口，详情显示「任务由 Codex 下发」。原有 `source` 仍表示业务依据。来源声明只决定回到哪个宿主，不增加权限。项目或 profile 由该宿主已配置的目标决定，唯一时直接使用，多个候选时让用户选择。选定目标的本机引用为 `bindingId`，无需模型填写。

## 4. CLI 和浮窗是两个进程，怎样对上同一条任务

先复用现有任务所有者与父子进程通信。同进程直接绑定。只有跨进程确实缺少可信关联时才增加下列登记通道，先在一个宿主验证，避免为每个宿主另建常驻服务。来源登记只做元数据关联，不能充当业务提案和授权通道。

以 Codex 任务 T1 为例，跨进程备选方案采用**独立的本机来源登记通道**。现有 [focusAssistant](../src/result.mjs) 只负责导航，结果卡片只负责展示。两者都不能承载来源绑定。

1. **入口固定来源。** `start` 由 [startRun](../src/daemon.mjs) 通过父子进程 IPC 传 `{request, callContext}`，其中 `callContext.sourceAgent` 原样取自模型通过校验的参数，子进程首次接纳时固定 T1。后续 `observe / act / session / stop` 沿用 T1，拒绝改绑。`local / vision` 在引擎接纳时登记，`workflow` 直接进 `runDesktop`，需在 CLI 分支单独传递。只读查询、安装和预览不抢占浮窗来源。
2. **找到唯一浮窗。** [Bridge](../src/bridge.mjs) 调用 `ensureTaskHost()` 后，由持有 UI 锁的 [launchAssistant](../src/assistant.mjs) 提供独立的 `origin-v1` 本机 Unix socket。沿用当前用户私有目录和 HOME 隔离，限制为同用户、定长元数据、白名单操作。冷启动和已有浮窗走同一登记流程。禁止用启动浮窗的进程信息判断后续任务。
3. **登记并匹配原生活动。** 工作进程发送 `register(taskId, origin, workerPid)`，服务端检查任务归属、生成随机 `activityRef` 并回执。用实际 Swift 子进程 PID。Node 通过 Bridge 私有管道在首次展示前传给 [Service.swift](../native/Service.swift)，由 [TaskActivityLink](../native/TaskActivity.swift) 在 `TaskSignal` 中仅增加可选 `activityRef`。保留现有 512 字节上限、PID 和应用校验。浮窗按 `activityRef + pid` 关联原生 ticket 和 T1，未知引用只显示普通活动。一个任务的多个 worker 可有不同引用。原生浮窗通过现有父子进程管道向 Node 查询引用对应的任务 ID 和来源显示名，不从活动标题解析宿主。
4. **处理没有 worker 的 float。** `float --from-agent codex` 先登记模型声明的运行态来源，通过独立通道的 `attach` 关联浮窗，再显示。已有其他任务或草稿时新增可选来源，不能覆盖正在编辑的目标。单纯打开设置、查看状态、被动进度提示均不改来源。
5. **用户开始编辑就固定归属。** 以明确选中的任务或当前唯一的运行态为准，绑定 `draftId → taskId → originId`，浮窗标出「来自 Codex · orders」。有多个候选且未选定时先选任务。禁止把 [TaskActivityHost.render](../native/TaskActivity.swift) 最后显示的活动当作路由依据。任务自然结束后，在同一运行态保留已选来源供下一条输入使用。用户停止、切换归属或目标失效时，已有草稿保留并重新确认去向。
6. **先写入，再查表。** [Panel.swift](../native/Panel.swift) 和 [Assistant.swift](../native/Assistant.swift) 将未经裁剪的原文和 `draftId / submissionId` 送到统一入口。所有有效提交都[写入同一输入队列](complex-task-handoff.md)，冻结 `inputRev` 和来源任务。随后按[用户要求和能力缺口](complex-task-handoff.md#routing)标记处理方。两条路径均有调度记录，宿主交接读取同一份原文，不重复追加。原文不经活动信号或登记 socket 传输。
7. **释放和重试。** 登记请求用 `taskId + workerPid` 幂等，冲突拒绝覆盖。worker 退出移除活动引用，运行态关闭释放选中来源。旧版浮窗不支持登记时返回「任务可运行，来源未绑定」，禁止把正文发给碰巧在运行的宿主。

## 5. 从来源到新会话的最后一步

按 `sourceAgent + bindingId + handoffId` 选择[宿主鼠标操作方案](host-window-handoff.md)。仅用鼠标点击可见入口、聚焦输入框，键盘输入原文和执行说明，核对后点击发送。按空白编辑区、新会话标题和带编号的回复核验，允许同窗新建会话。禁止通过接口、粘贴或直接写控件输入消息。

交接由 `taskId + submissionId` 去重。新对话中的模型通过插件显式传入 `sourceAgent` 和 `handoffId` 承接任务。将 `op=handoff, command=claim` 纳入插件必填校验，关联原记录和新调用，不能覆盖原来源或再投一次原文。新会话的受限插件连接独立核对实例、项目、会话、权限范围和有效期。用户可见编号、来源字符串、同用户 PID 或工作区标题均不能单独授权。通过同一绑定用 submit [回写结果](complex-task-handoff.md#refactor)，实际动作仍由原运行态核准并执行。旧插件仅能聊天时标记为未承接。

## 6. 验收（待执行）

| 场景 | 必须观察到的结果 |
| --- | --- |
| 安装插件后查看 Skill、工具说明、工具 schema | 三处都标出模型必填 `sourceAgent`，无默认值。安装输出明确说明必填规则 |
| 有 Codex 环境、已配置 Codex 插件，模型却只传 op 和 goal | 返回 `SOURCE_AGENT_REQUIRED`，不创建任务、不建会话、不读屏。补传 `codex` 后只创建一次 |
| DSH 原生两条分支、TRAE 插件、包内 CLI 漏传或传空白 | 全部拒绝。传 `unknown` 或错误类型也不能进入任务队列 |
| 同一台机器用独立 CLI 省略来源 | 仍可运行，记录未知，不能沿用上次插件的来源 |
| Codex 与 TRAE 先后创建任务，编辑第一条草稿期间第二条进入 | 第一条草稿仍关联 Codex。已有任务停止无需重新传来源 |
| 分别提交 127、128、129 单位 | 推荐策略下同一能力需求不因长度改变去向。原阈值对照下 127 留在本机，128 和 129 选宿主。都先核对原文和授权，每次获准交接只发一条消息 |

本页只定义接入要求。当前安装包没有上述强制校验，新会话和回调仍需按宿主分别验证。
