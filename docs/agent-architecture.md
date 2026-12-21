# OpenSkydive 应该自己做多少 Agent 能力

2026-12-18 · 架构调研与建议 · 基于本地 e797b72 及当日工作区。下文分开记录已验证行为和建议设计。没有切换当前产品运行时。

后续的[实时人机协同设计](live-collaboration.md)细化了主 Agent、任务队列与原生执行器的分工，涵盖键鼠组合手势、用户接管、语音多任务、页面连续性和记忆写入。

## 决策

**一个任务只由一个宿主 Agent 管理。** 宿主负责对话、目标、权限边界与跨任务上下文。CLI、MCP 和 DSH 插件提供本机感知及执行。通用导航只复用经过验证的步骤，每次按当前屏幕重新定位目标。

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
