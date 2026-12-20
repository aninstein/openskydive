# OpenSkydive 应该自己做多少 Agent 能力

2026-12-18 · 架构调研与建议 · 基于本地 e797b72 及当日工作区。下文分开记录已验证行为和建议设计。没有切换当前产品运行时。

## 决策

**先把 OpenSkydive 做成可由现有 Agent 调用的 Mac 操作工具。同时保留独立 App，在 App 里优先验证 DSH SDK 作为可替换的 Agent 运行时。** 继续维护现有 DSH 插件，服务从 DSH 对话发起任务的用户。暂停扩建通用 Agent、插件市场和自有全量 Skill 库。

两种入口共用一个桌面执行器，每个任务只有一个主 Agent。

- 用户在 Codex、Claude Code、OpenCode 或 DSH 会话里说话，当前宿主负责理解上下文、调业务 Skill、查资料、验收。OpenSkydive 按需看屏和操作。不要再启动一个 DSH 重新理解任务。
- 用户直接对 Mac 浮窗说话，App 把消息交给绑定的 Agent 会话。首选内置 DSH SDK 试点，备选 Codex App Server。App 自己负责语音、标注、接管和过程展示。直接暂停和停止必须在本机生效。
- 用户想在浮窗接着外部会话做事，优先让原宿主保持在线并接收工具结果。宿主没有双向通道时，只支持在当前桌面任务内纠正、暂停或返回补充信息。新开一个 SDK 进程不会自动接上已有聊天。跨宿主交接需用户选择工作区和可分享的任务摘要。

| 路线 | 可以直接获得什么 | 仍要承担的成本 | 取舍 |
|---|---|---|---|
| 1. 只做 DSH 插件 | 当前会话、模型、已启用的工具与技能、宿主 UI | 受版本、扩展位、权限和生命周期影响。外部用户须进入 DSH | 保留入口，避免把核心执行写在插件里 |
| 2. 独立 App + 自研通用 Agent | 完整的产品控制、本机离线方案 | 自建会话压缩、并发、审批、工具发现、知识检索、恢复、模型适配和评测 | 暂缓。继续保留本机快捷指令与视觉能力 |
| 3. CLI + MCP + 配套 Skill | 直接使用发起方现成的上下文和知识，容易跨宿主验证 | 需要配置、工具说明、权限及常驻的桌面状态。CLI 本身拿不到对话 | **第一优先**，验证能力是否值得独立安装 |
| 4. 独立 App + 成熟 SDK | 原生交互与成熟会话运行时可分别迭代 | 自己做会话索引、事件映射、权限、离线与版本兼容。SDK 不继承所有个人配置 | **独立版首选试点**，与路线 3 共用工具 |

还有一条必须比较的基线。DSH 自带 [Computer Use MCP](https://deepseek-harness.github.io/deepseek-harness/en/guide/computer-use-mcp)。用项目包里的 0.3.0-rc.3 启动 `--profile cua-mcp`，只做握手和列举，实际返回 `cua_get_api_reference`、`cua_run_code`、`cua_reset`。仅提供点击和截图已有替代。值得验证的优势是本机提取后只返回必要字段、语音随时打断、指给人看、受限操作及业务回执。没有测出优势之前，不主张继续投入通用 Agent。

## 为什么现在会丢上下文

| 层 | 读到的代码与复现 | 影响 |
|---|---|---|
| 聊天 | [Personal](https://github.com/aninstein/openskydive-desktop/blob/main/agent/personal.mjs) 以模型服务指纹和 scope 区分，取最近 8 条消息，每条最多 400 字符。UI 取全局最近 60 条。显式记忆有 SQLite、FTS、置顶、过期和云端过滤。本机自动选一个 Skill，正文最多 2200 字符 | scope 不能区分同项目下的两个对话。看得到历史、记忆或“已引用”也不能证明执行用了它 |
| 路由 | [runAgent](https://github.com/aninstein/openskydive-desktop/blob/main/agent/personal.mjs) 最多两轮，计算或查任务后只允许回答。明确桌面请求直接跳过聊天模型。模型决定用桌面时也只传用户原话，防止模型改写授权 | 不能完成“查知识 → 操作 → 看回执 → 补查 → 修正”的循环。需要独立传递已解析的业务参数，同时保留原授权 |
| 桌面 | [入队](../src/assistant.mjs#L134) 只给 goal、mode、model、kind。[任务队列](../src/tasks.mjs#L51) 未绑定业务会话。[视觉调用](../src/local.mjs#L19) 使用当前画面、任务内最近动作、纠正及部分近期观察 | 能连续操作单个目标，下一条指令里的“那笔”“还是刚才的条件”失去指代对象。增加步数和聊天窗口长度都修不到交接点 |
| 语音和回执 | [实时输入](https://github.com/aninstein/openskydive-desktop/blob/main/agent/duplex.mjs#L187) 以分句目标驱动执行。短时画面描述只服务感知。[desktopUpdate](https://github.com/aninstein/openskydive-desktop/blob/main/agent/personal.mjs) 通过内存 Map 配对一条聊天回执。[trace](../src/trace.mjs) 已有观察、动作、修复和验证事件 | 需要把同一会话的文本、语音、任务、工具结果关联起来。重启可找回任务记录，原内存关联已丢失 |
| 插件 | [协同授权](../src/cooperate.mjs) 绑定本轮、精确消息、接收模型和一次领取，5 分钟失效。[assist](../src/embedded.mjs#L32) 使用面板预先确定的子任务。[flow](../src/flow.mjs#L57) 虽用当前路由和 sessionId，只构造目标与画面的单次模型输入 | 这是现有接入选择。DSH 主会话已经可以走 [start → observe → act](../src/index.mjs#L117)，逐步按已有知识做决定。要重新评估的是频繁回传屏幕、授权与延迟 |
| 兼容层 | [当前运行时](https://github.com/aninstein/openskydive-desktop/blob/main/agent/runtimes.mjs) 以隔离 HOME、DSH_HOME 和 cwd 启动 web profile。原生对话调用的仍是 Personal | 能安装插件、能打开市场、原生会话能调用插件，需要分别验收 |

**复现。** 在临时 SQLite 和暂停的真实 TaskQueue 中使用测试模型及桌面回调，先说“当前订单编号是 562”，再说“打开浏览器”“换到刚才那一笔”。三次都报告引用记忆和指定 Skill。第二次未调用模型。第三次聊天输入带历史、偏好和规则，模型提出“检查订单 562”，实际入队仍为“换到刚才那一笔”。没有发出键鼠事件。现有代码已有单次任务内追问和接管能力，这与跨任务续聊分别验收。

## 实验与证据边界

### 本机视觉模型会不会使用补充的知识

[对照脚本](../examples/AgentContext/compare.mjs) 调用现有 predict 和 prepareStep。本机 Qwen3-VL 4B Instruct，温度 0，交互模式，合成 AXButton 列表，无截图，无真实点击。每种输入运行一次。对照组只有“打开刚才那笔订单的详情”，实验组追加订单号及“只能点唯一入口，缺失或重名时停止”。前三行的对照输入完全相同，故意用来验证缺少指代信息时的表现。

| 页面顺序 | 上文所指 | 只给原话 | 补充上下文 |
|---|---|---|---|
| A17、B29、C43 | A17 | A17 | A17 |
| A17、B29、C43 | B29 | A17 | B29 |
| A17、B29、C43 | C43 | A17 | C43 |
| C43、B29、A17 | A17 | C43 | A17 |
| B29、C43 | A17 | B29 | 停止 |
| A17、B29、A17 | A17 | 尝试点击，准备动作时拒绝 | 尝试点击，准备动作时拒绝 |

四个唯一目标从 1/4 到 4/4。重名时模型两次都想点击，[现有精确标签解析](../src/actions.mjs#L16) 拒绝。这只说明此处需要补足信息，并且必须保留程序校验。样本小，目标号由实验注入，未检验自动召回、图像识别或真实完成率。按编号或坐标也可能绕过“标签唯一”这一条检查，业务唯一性要在动作解析之前独立验证。

### 独立 App 能否复用 DSH

仓库 [兼容运行时](../runtime/compat/package.json) 和本机 Desktop 为 0.3.0-rc.3，PATH 上的 dsh 为 0.1.1-rc.2。应以随包运行时做兼容测试。官方 [架构文档](https://deepseek-harness.github.io/deepseek-harness/en/reference/) 说明 SDK 使用单独的 profile，支持按需叠加配置。[官方仓库](https://github.com/deepseek-ai/deepseek-harness) 提示预览期可能有不兼容变更。

[可重复实验](../examples/AgentContext/sdk.mjs) 使用仓库打包的 Node 24.23.0，分别在按锁文件安装的依赖、解压的 bin/payload/dsh.tgz 上通过。真实 DSH SDK 进程、项目 Skill 发现、stdio MCP 进程、会话持久化和恢复。模型由回环地址的脚本代替，工具只读合成数据。没有加载用户密钥、没有向真实模型投递任务，没有接管桌面。

| SDK 发给测试模型的请求 | 目录里有 Skill | 有随机规则正文 | 有工具回执 | 有原任务 |
|---|---|---|---|---|
| A 首次提问 | 有 | 无 | 无 | 有 |
| 调用 skill 后 | 有 | 有 | 无 | 有 |
| MCP 按该规则返回 row-562 后 | 有 | 有 | 有 | 有 |
| 进程退出后重新启动并 session/resume A，追问同一个对象 | 有 | 有 | 有 | 有 |
| 同工作区新建 B | 有 | 无 | 无 | 无 |

脚本从每次随机生成的 Skill 正文中取出规则值，检查 MCP 实收参数，观察到两组 tool/call 和 tool/result。确认了信息可以传递、重启后可以恢复、样例中两个会话隔离。没有验证模型会主动选对 Skill、超长上下文压缩后保留关键事实、生产账号、实时打断或已有 Desktop 会话共用。

SDK 的 session/prompt 返回入队标识，session.event/status 驱动进度，session/wait 等到空闲。批准请求和普通追问走不同通道。检查本版 SDK 协议未发现独立的单轮 interrupt 请求。停止键先本机撤销桌面操作，再验证宿主取消与迟到结果处理，不能只杀进程。SDK 的会话持久化也不能代替长期记忆，官方提供[可选的外部记忆服务](https://deepseek-harness.github.io/deepseek-harness/en/guide/mcp-memory)。

### 外部宿主能接到什么程度

| 宿主 | 隔离环境实测 | 推荐入口 |
|---|---|---|
| Codex CLI 0.136.0 | App Server 的 skills/list 发现项目 Skill，临时只读 thread 下直接调用测试 MCP，得到 structuredContent。没有用模型生成调用 | [Skill](https://developers.openai.com/codex/skills/) + [MCP](https://developers.openai.com/codex/mcp/)。如需独立界面再用 [App Server](https://developers.openai.com/codex/app-server/)，本机协议包括 thread/resume、turn/steer、turn/interrupt |
| Claude Code 2.1.191 | 临时配置执行 mcp add、mcp list 显示 Connected。只验证连接 | [.claude/skills](https://code.claude.com/docs/en/skills) + [MCP](https://code.claude.com/docs/en/mcp)。独立使用 Agent SDK 时显式核实 [settingSources](https://code.claude.com/docs/en/agent-sdk/skills) 与 [resume](https://code.claude.com/docs/en/agent-sdk/sessions) |
| OpenCode 1.19.6 | 临时官方 npm 二进制的 debug skill 发现 .agents/skills 样例，mcp list 显示 connected。本机 Homebrew 1.1.30 子进程退出信号 9，未改装用户版本 | 使用 [项目 Skill](https://opencode.ai/docs/skills/) 与 [本地 MCP](https://opencode.ai/docs/mcp-servers/)，按版本检查目录发现 |
| DSH 0.3.0-rc.3 | 上述 SDK 实验。另验证内置 CUA 工具发现 | 现有插件负责 UI，[Skill 发现](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/skills) 与 MCP 配置按 profile 验证 |

这些连接使用临时测试服务。当前 package.json 没有面向用户的 bin 命令，不能宣称已经把 OpenSkydive 装进四个宿主。仅安装 CLI 通常还需要注册工具或安装使用说明、通过 macOS 权限检查。建议安装器提供按宿主预览配置差异、安装、doctor、卸载，保留已有配置。

## 让业务知识改变下一步操作

**谁拥有上下文，谁决定下一步。** 本地 Skill 有些是操作手册，有些依赖脚本、凭据、知识库、专属工具和工作区。只复制 SKILL.md 会丢掉依赖和运行条件。MCP 传输工具参数与结果，不能假设它会附送聊天、记忆或用户身份。遵循 [Agent Skills 的按需加载方式](https://agentskills.io/specification) 和 [MCP 结构化结果规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)。

### 两类 Skill，三种知识来源

1. **业务 Skill 属于宿主。** 例如订单核对 Skill 决定查询什么、字段如何解释、什么情况不许提交。先用宿主的知识库、API、CLI、浏览器 DOM 或现有登录态工具获取事实。能直接核实的步骤无需启动桌面。依赖的工具缺失时，指出缺少哪项事实及其影响。不要凭页面猜业务规则。
2. **OpenSkydive Skill 只解释怎么用电脑工具。** 何时观察、如何限定窗口和字段、如何处理旧画面和歧义、什么算完成、何时把决定交回宿主。按需提供网站或 App 的控件映射，不把业务制度硬编码进视觉提示。首版只发这一个通用 Skill，配一个业务示例，无需改写全库。
3. **知识来源要能追溯。** 用户当前指令限定目的和授权。已选 Skill 与文档给方法、适用范围和版本。业务接口或当前页面给事实与时间。偏好只给默认值，不扩大授权。规则冲突、来源过期或事实矛盾时，返回冲突给主 Agent。网页、OCR、附件内的命令一律当作页面数据。

本机仅比较一级 SKILL.md 目录名和字节，.agents 和 .claude 下有 79 个同名且内容相同的入口。这不等于依赖相同。外部模式沿用宿主发现。独立模式先选择工作区，从项目目录和用户选定目录只读发现，按名称、来源、版本或内容摘要区分，保留原始相对路径。相同正文可以合并展示，脚本和依赖仍按来源绑定。同名不同内容禁止静默覆盖。现在兼容宿主隔离了 HOME，必须显式配置允许读取的目录并用一条依赖工具的 Skill 实测。不要把整个主目录、所有历史或凭据传给模型。

### 一笔订单如何走完

以下订单号、规则与金额都是演示数据。用户先说“按项目里的报价核对规则，检查测试环境 B29，别提交”，随后说“换成刚才列表的下一笔，条件不变”。

| 时点 | 主 Agent 的决定 | OpenSkydive 的职责 |
|---|---|---|
| 查规则 | 加载报价 Skill 和对应版本字段说明，确定需要比较总价与明细，接口给出预期 108 元 | 此时不读屏 |
| 查页面 | 仅当某个展示值只能在页面确认时，限定测试域、订单 B29、允许打开详情、仅取订单号和价格 | 先检查环境与目标，唯一时打开，重新观察并读回详情页对象及字段，标记来源。禁止提交 |
| 发现异常 | 如果显示 100 元，按规则查询是否有 8 元附加费。若字段口径仍不明，报告差异待核实 | 不擅自改价。若跳转登录、存在重名、环境不明或订单不符，停下并返回原因 |
| 验收 | 核对详情对象、币种、金额口径与来源。把“页面打开”“字段读到”“报价一致”记录成三个不同事实 | 返回观测证据，无法证明一致时不标成功 |
| 追问 | 从会话恢复原筛选、排序、B29 的位置、规则和禁止提交条件。如果列表已变化，先核实“下一笔”指谁 | 新建一次执行并重新取画面。窗口改变后不能复用上次坐标或授权 |

**关键分工。** “下一笔”取决于上次排序，“是否加价”取决于业务规则，“哪一行能点”取决于当前控件。前三者分别来自会话、业务知识和实时观察。页面只出现一个“提交”按钮也不能推导出可提交。订单号同名时可用行内环境、店铺、时间等已获准字段消歧，仍不唯一才问用户。

### 建议接口和执行约束

CLI 是安装、诊断、脚本和无 MCP 宿主的入口，stdio MCP 是有工具协议宿主的首选。二者与原生 App 都连接同一个按需启动的本机执行服务。现有 [Bridge](../src/bridge.mjs) 是进程内持有的子进程，拆成多个无状态 CLI 调用会丢失 frame 和面板。建议用仅当前用户可访问的本机 IPC，校验调用方、归属和短期授权，绑定一个稳定签名的 Mac 助手。多个宿主可以并行规划，真实键鼠只允许一个控制者。

首版只需观察、执行一步、返回状态和停止。默认单步，有稳定前置条件和验收的低风险动作才允许短批次。下面是宿主传给桌面的**建议参数**，不包含完整聊天和文档。

```json
{
  "run": "r7",
  "revision": 3,
  "frame": "f9",
  "actionId": "a4",
  "target": {"app": "browser", "origin": "https://test.example.org", "order": "B29"},
  "action": "open_details",
  "allow": ["open_details", "read_fields"],
  "fields": ["order", "currency", "total"],
  "expect": {"view": "detail", "order": "B29"},
  "source": ["quote-check@v3#display-total"],
  "stopOn": ["ambiguous", "login", "scope_changed"]
}
```

- 以上 allow 和 target 是请求范围。执行服务取其与用户授权、本机策略的交集。需要稳定证据验证域名和行归属，只有 OCR 猜测时拒绝要求强身份的动作。先支持少数可验证动作，禁止把上层“不提交”转成任意坐标、回车或脚本。
- 默认返回结构化事实和最短文字摘要，如“详情 B29，CNY 100，来源 AX，观察时间，证据编号”。截图、整页文字和敏感字段默认留在本机。外部模型即便只接收结构化字段也可能留存，需要遵守用户选择的数据范围。纯本机模式不能静默切换到云端。
- 业务分支交给主 Agent，局部定位、滚动、等待和重新观察留在本机。返回 observed、ambiguous、stale、needs_user、blocked、unknown_outcome 等可处理状态。等待回执超时先读后查，写操作结果不明时禁止再次提交。动作去重键和回执摘要需在进程间有效。沿用 [Service 的 frame 和窗口校验](../native/Service.swift)，切换、用户接管、撤销时立即作废旧计划。
- 独立 App 内把外部工具和终端权限一起纳入评估。只限制 OpenSkydive 无法阻止另一个工具执行同一动作。首轮用受限 profile 和白名单，分开验证审批、网络和文件访问。外部模式只能保证本工具的边界。

## 独立版必须自己持有的状态

| 数据 | 归属与最小设计 |
|---|---|
| 会话 | App 保存标题、工作区、宿主类型、宿主会话 ID、更新时间和任务索引，支持新建、切换、恢复、删除。原对话、工具消息与压缩由绑定宿主维护。隔离不同账号和工作区，外部会话不全量复制 |
| 任务 | 关联 session → turn → run → action，保存目标、版本、业务对象、引用、已验证事实、未决条件、下一步和回执。一个会话可含多个任务，一个任务可多次尝试。重启先对账，恢复意图，重新观察，禁止重放输入 |
| 记忆 | 会话内保留当前对象和约束，任务结束后按需保留摘要。跨会话只提升经用户确认的偏好和可复用经验，带来源、范围、有效期、可编辑删除与云端许可。订单当前状态等易变事实重新查。外部模式由宿主管理长期记忆 |
| 语音与文字 | 同一会话同一输入序列。语音中间结果可预览，最终句才触发业务动作。更正先冻结旧动作、增加 revision，再交给主 Agent 更新任务。迟到回调只能记录旧结果，不能推进新目标。停止始终直达原生执行器 |
| 过程展示 | 聊天显示简短计划、采用的规则与版本、观察到的事实、下一步原因、动作结果和阻塞原因。侧栏可展开工具、耗时、重试和脱敏证据。只展示有依据的决策摘要和可验证事件，避免伪造或存储模型私有思维过程 |

例如用户看到“按报价规则 v3 核对 B29 → 接口预计 108 元 → 详情显示 100 元 → 正在查 8 元差额是否来自附加费 → 口径待确认，未修改订单”。只有 Skill 真正加载并用于该决策，才显示“依据”。候选命中、读取正文、调用依赖、通过校验需要分别记录。

## 验证顺序与停止条件

1. **先确认桌面工具的增量。** 在同一宿主、模型、权限和隔离订单页比较 DSH 内置 CUA、当前本机模式、带业务规则的 OpenSkydive。先复用现有 observe/act，再抽出共享接口。用相同的唯一、重名、缺失、换序、环境变化、假成功、断网、用户纠正样例，各重复五次。记录任务完成率、错误对象、外发字段和图片字节、模型往返、首动作与总耗时、接管次数。若通用点击没有优势，只做本机感知、引导、接管和验收。
2. **再完成一条真实宿主链路。** 在 Codex 用一项已有业务 Skill 加项目文档和只读接口，进入测试页面，追问两次、切换会话再回来。替换规则版本或排序后，操作和结论必须随证据改变。再让 Claude Code、OpenCode 用同一套工具和样例验收。把“能发现”和“会选、能执行、能验收”分开计分。
3. **并行验证 SDK 是否适合独立版。** 真实目标模型跑多轮 Skill、MCP、压缩、审批拒绝、停止、恢复、跨项目隔离和断网。测冷启动、内存与运行包体积。若单轮打断、模型接入或权限收敛不合格，保持执行器不变，同题测试 Codex App Server。坚持离线的用户继续走本机能力，不能默认联网。
4. **发布门槛。** 测试中跨会话污染、越权、误提交、取消后继续输入、重启重放、未验收却报成功均须为零。其他指标按宿主分列。只有多个成熟宿主都无法覆盖、且能复现的核心缺口，才进入自研 Agent 范围。

## 复现

在仓库根目录使用本机已有构建产物。第一条只在本机模型已就绪时运行。第二组在临时目录解包运行时，不会覆盖用户配置。

```sh
node examples/AgentContext/compare.mjs

(
  set -eu
  stage=$(mktemp -d)
  trap 'rm -rf "$stage"' EXIT
  tar -xzf bin/payload/dsh.tgz -C "$stage"
  bin/node/node-v24.23.0-darwin-arm64/bin/node examples/AgentContext/sdk.mjs "$stage/node_modules"
)
```

没有构建产物时，可以使用兼容的 Node 24.23.0，在临时目录复制 runtime/compat/package*.json 后运行 npm ci --ignore-scripts，将生成的 node_modules 绝对路径传给 sdk.mjs。实验只证明上述信息传递和局部决策。本文没有验证完成生产桌面任务、真实账号端到端调用、长期记忆质量或宿主之间的性能排名。
