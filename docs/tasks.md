# 长任务、定时与事件唤醒

此文对应本地源码。下文用 `openskydive` 表示 `node src/cli.mjs`。已有发行包需要更新才能用这些命令。设计背景见[架构稿](long-running-tasks.md)，运行数据见[验证报告](benchmarks/long-tasks.md)。

## 先跑一个例子

```sh
openskydive task auto '{"goal":"等 20 秒后再查","sources":[{"type":"after","seconds":20}]}'
openskydive task list
openskydive task status TASK_ID
openskydive task follow TASK_ID
```

注册成功会返回 `taskId`。命令可以退出，也可以用 `follow` 接收下一个需要处理的结果。断开 follow 只关闭观察连接。用 `task history TASK_ID` 查看状态转换。时间统一返回 UTC 毫秒。修改命令可追加 `'{"expectedGeneration":1}'` 防止旧界面覆盖新决定。

| 命令 | 用途 |
|---|---|
| `task decide JSON` | 只判断，不注册，不提交外部操作 |
| `task auto JSON` | 按用户意图、当前阶段和可核实的等待源判断是否登记 |
| `task wait --spec build.json` | 明确要求等指定条件，仍遵守停止、授权和不明写入保护 |
| `task check TASK_ID` | 请求一次只读复核，服从服务端 Retry-After |
| `task pause / resume / cancel` 后接 ID | 暂停主动检查、恢复并补查、永久取消等待。暂停仍计入硬截止，取消不会终止远端作业 |
| `task health` | 查看进程 ID、活动等待、监听数和在途查询 |
| `task resolve TASK_ID '{"confirm":true}'` | 本机确认探针问题已修复后再查。投递结果未知时必须另传 result 为 delivered 或 cancelled。预算耗尽要明确开启新任务 |

### 什么情况下转成长任务

**只有自然语言目标时**，先由操作者给一个固定的只读连接器绑定真实 resourceId。这一步不启动任务。下面的 B31 和文件路径要换成真实值。命令行、本地对话、MCP 和原生插件共用相同的判断逻辑。

```sh
openskydive connector put '{"name":"ci31","type":"file","resourceId":"B31","path":"/absolute/path/B31.json","fields":["passed","failures"]}'
openskydive local '{"goal":"等 B31 编译完成后告诉我通过项数和失败轮数。"}'
```

MCP 使用 `openskydive_task` 传 `{"command":"auto","spec":{"goal":"等 B31 编译完成后告诉我结果。"}}`。DSH 在同样参数上加 `"op":"task"`，需要回到原会话时在 spec 里加 `"resume":"agent"`。明确的目标 ID 必须完整且唯一匹配预绑定来源。没有同名来源、多处匹配和授权不明都不能靠模型猜测。未绑定时可由宿主提供下一节的结构化回执。

系统使用本机模型区分“查现在”和“将来继续”。自动匹配到来源时默认 resume=local，可显式覆盖。识别为一次查询时只返回决策，由调用方完成单次查询。仅有用户请求且没有预计耗时时，先读取真实状态再判断。没有收到有效审批的外部写入、已停止的观察和过期的凭证不能靠等待自动放行。停止已有任务用 `task cancel`，自然语言判定本身不会取消已有订阅。

判断单位是步骤。Agent 在拿到工具回执、发现外部依赖、顶层收到定时要求时调用 auto。CLI 可直接执行 `task run -- PROGRAM ARG ...`，由本机独立进程一次启动程序、监听退出、原子写入结果文件。它丢弃标准流，适用于无需交互、有独立产物或日志的构建。程序参数和命令不会写入调度库。CLI 是唯一能启动该程序的入口。已有异步请求应只传入回执，严禁再次提交。

1. 用户停止或接管时返回 stop。审批、授权、身份冲突、请求已发出但效果不明时返回 review。已有终态返回 verify，交原执行器验收。前台交互继续原路径。
2. 区分用户要“一次查当前状态”还是“等到结束再做下一步”。宿主负责解读原话。可在 decide 或 auto 传 `"intent":"local"`，使用已安装本机模型额外判断。模型仅看用户请求，不能提供资源 ID、动作或授权。无法使用本机模型时返回 review。等待期间不持续推理。
3. 没有可核实的来源时返回 needs_source 或 continue，不建空等待。明确时间、已订阅的事件、202 加资源 ID 或 ETA 超出短检查预算可直接转入等待。预算取 30 秒和本轮剩余时间减 5 秒中的较小值。
4. 不确定时先返回 checking，调度器拉一次快照。短操作直接完成。状态持续未变，经过至少 5 秒和两次无进展复查，或达到短检查预算后转为 waiting。发起方无需占着桌面轮询。进度变化只更新状态，失败、满足条件或用户处理事项才结束等待。
5. 有独立步骤时按依赖推进。每个步骤分别检查截止、资源身份、预算、状态版本、暂停和取消。恢复使用新观察，旧屏幕坐标、密钥、点击和提交都不会被恢复。

```sh
openskydive task decide '{"goal":"等编译完成后读报告","resource":{"id":"B31","connector":"ci"},"observation":{"state":"running","etaSec":3600}}'
openskydive task decide '{"goal":"只看现在的状态","intent":"local","resource":{"id":"B31","connector":"ci"},"observation":{"state":"running"}}'
```

`observation` 支持 state、resourceId、httpStatus、etaSec、remainingSec、retryAfterSec、elapsedSec、unchanged，以及布尔值 blocked、subscribed、background、exclusiveResource、interactive、activeInput、cancelled、stopped、paused、takeover、unknownWrite、needsApproval、unauthorized。预测仅决定调度方式，成功必须靠新证据。

## 轮询、监听与复核

操作员预先配置只读连接器。每个连接器固定一个资源地址，HTTP 使用 HTTPS 或本机回环，禁止凭据、查询串和跳转。状态接口若需要私有认证，使用已有的本机代理或受控脚本把结果写入私有 JSON 文件。不要把令牌放在任务描述或检查点中。resourceId 是可选的自动匹配条件，设置后显式任务也必须使用相同 ID。

```sh
openskydive connector put '{"name":"ci","type":"http","url":"https://ci.example.org/jobs/B31","fields":["passed","failures"]}'
openskydive connector put '{"name":"report","type":"file","path":"/absolute/path/report.json","fields":["passed","failures"]}'
openskydive connector list
openskydive task auto '{"requestId":"once-B31","goal":"编译成功后读报告","resource":{"connector":"ci","id":"B31","sha":"a91fc28"},"observation":{"httpStatus":202},"sources":[{"type":"poll","firstSec":5,"capSec":60}],"then":{"connector":"report","id":"B31"}}'
```

状态 JSON 例如 `{"id":"B31","state":"succeeded","revision":18,"sha":"a91fc28","passed":52}`。可通过 idField、stateField、revisionField 改顶层字段映射。project 和 sha 一旦绑定必须匹配。只保留状态、版本和 fields 白名单中的短标量。revision 使用单调整数。默认成功值为 success、succeeded、completed、done、passed、finished，失败值为 failure、failed、cancelled、canceled、error、rejected，可用互斥小写数组 success 和 failure 覆盖。HTTP 202 只表示受理，429、503 和暂时不可用会退避。then 是独立的受限读取，支持目标资源与主步骤不同。

文件连接器监听父目录并重新打开路径，支持原子替换。HTTP 连接器可另加固定的 `stream` URL 订阅 SSE。事件只触发回查，断线恢复后补快照。探针按授权域合并在途请求，全局最多 16 个，每连接器 4 个。可选 limits.maxIdleSec 限制状态和版本均无进展的时长。超出后交原会话诊断或等待人工，不重发业务动作。可用 limits.maxProbes、probeTimeoutSec、maxReasoningTurns 限额，默认分别为 2000、8 秒和每个周期计划 20 次推理投递。deadline 为带偏移的 ISO 时间或 UTC 毫秒。普通等待默认最晚初始触发后一天到期。

## 事件上报

```sh
openskydive task wait '{"sources":[{"type":"event","source":"qa","topic":"artifact.reviewed","key":"B31","from":"checking","to":"passed","stableSec":2}],"baseline":{"state":"checking","revision":1}}'
openskydive event emit '{"source":"qa","topic":"artifact.reviewed","key":"B31","eventId":"e2","revision":2,"data":{"previous":"checking","state":"passed"}}'
```

支持 `mode: received`、`mode: changed`、指定 from/to、稳定时间 stableSec 或超时无心跳 silenceSec。跨进程 CLI 发布可以附目标 taskId，严格限于该订阅。缺版本、乱序或缺少可信前态时不推断发生了状态转换。无快照的上报需要可靠生产者保留事件并按同一 eventId 重试直到收到 accepted。重复内容幂等，不同内容复用 ID 会报错。事件先于订阅且来源不能重放时，无从恢复已经发生的边沿，请先登记。

需要 webhook 时显式启动 `openskydive event serve --file ingress.json`，仅绑定 127.0.0.1，进程应保持运行。配置含 port、source、topic、key、secretFile，可选 taskId。私钥文件需为当前用户所有、仅本人可读，长度 32–4096 字节。中继向 /event POST 原始 JSON，X-Wake-Timestamp 为十位 Unix 秒，X-Wake-Signature 为以文件原始字节作密钥、对时间戳加英文句点再加原始请求体求 HMAC-SHA256 的小写十六进制结果。只接受五分钟内且资源一致的签名请求。未部署公网入口。

## 定时与分支

```sh
openskydive schedule preview '{"type":"cron","expr":"0 9 * * 1-5","zone":"Asia/Shanghai"}'
openskydive schedule put '{"goal":"工作日读取任务报告","sources":[{"type":"cron","expr":"0 9 * * 1-5","zone":"Asia/Shanghai","misfire":"coalesce","overlap":"skip"}],"repeatCount":10,"then":{"connector":"report","id":"B31"}}'
openskydive schedule edit TASK_ID '{"rule":{"type":"interval","everySec":1800,"anchor":"finish"}}'
```

单次用 `after + seconds` 或 `at + at`。周期支持五段数字 cron、IANA 时区和 interval。anchor 取 start 或 finish，错过时可 skip、coalesce 或 catch_up，分别表示跳过、合并、有限补跑。默认合并，补跑默认最多 3 个。每次独立实例，存在未完成的前一次时默认跳过，overlap 可设为 coalesce。周期计划默认 1000 次或 366 天。暂停、恢复和取消使用任务控制命令。

单步骤用 sources 配合 match=all/any、notBefore 和 deadline。存在探针时，它是权威来源，事件不能绕过查询。多分支用 `task plan --spec plan.json`，最多 32 步，依赖只能引用排在前面的步骤。条件不匹配的分支会关闭，独立分支同时启动。

```json
{
  "requestId":"build-plan-31",
  "steps":[
    {"stepId":"build","resource":{"connector":"ci","id":"B31"}},
    {"stepId":"reminder","sources":[{"type":"after","seconds":1800}]},
    {"stepId":"read","requires":["build"],"resource":{"connector":"report","id":"B31"}},
    {"stepId":"diagnose","requires":[{"stepId":"build","outcome":"failed"}],"sources":[{"type":"after","seconds":1}],"resume":"agent"}
  ]
}
```

## CLI、MCP 与插件如何继续

- 默认 resume=record，只登记结果。then 在成功后自动进行只读回查。resume=local 在结果确定后用本机模型生成一次只读验收意见，返回 assessment，不调用桌面或业务工具。resume=agent 把判断交给原会话。delivered 表示宿主已接收，业务结果看 outcome 和 receipt。
- MCP 可调用 `openskydive_task`，参数为 `{"command":"auto","spec":{...}}`。原 `openskydive` 工具和 DSH 插件使用 `{"op":"task","command":"auto","spec":{...}}`。只在 CLI 配置连接器、运行程序、启动接收端和设置登录服务。MCP 重开后在原工作区凭 taskId 重新查询，普通连接仅列本次已知任务。ID 要保密。
- 外部宿主无双向通道时 resumeMode=notify_only。结果保留在状态和待领取队列，无系统推送承诺。宿主适配器用 claim 领取，处理后以 taskId、lease 调用 ack，长处理每 20 秒 renew，租约 60 秒。外部系统必须按 dispatchId 去重，结果未知时先核实。普通 MCP 无法启动已经关闭的任意对话。
- DSH 原生插件使用原 Agent 的 followup 接口。Desktop 绑定线程、工作区和配置指纹，退出、切换线程或未连接凭据时等待重连。清空聊天会使旧绑定失效。切换会话不会把任务交给新会话。任务看板可检查、暂停、继续和取消。原授权不会自动延长。
- `workflow` 可传入 `wait`，`local` 和 `watch` 可传入 `spec`。watch 在短时观察仍未命中且有可验证来源时先停止桌面，再登记等待。Desktop 本地对话和本地 CLI 支持“20 分钟后提醒我检查编译”等明确延时请求。多步桌面操作始终需要新观察和原有输入检查。

## 运行和恢复

### 服务重启后能恢复什么

保存代码、重启桌面应用、重启调度器和操作系统睡眠是不同的情况。保存源码不会更新已经运行的进程。重新打包的宿主需要包含调度器及 croner 依赖。只要使用原来的调度目录和兼容的数据库版本，重连就沿用原任务 ID。不要因为连接短暂消失而重新提交任务。

| 等待类型 | 重连后的行为 | 可能错过什么 |
|---|---|---|
| 轮询、文件和 SSE | 重建监听，立即安排一次读取，仍尊重 Retry-After | 离线时发生且未保留的中间变化。重新请求完成前，状态可暂时保持 waiting |
| 定时 | 先结算已经到期的本地定时器，再响应首次查询。周期按 misfire 处理 | 没有进程运行时无法准点执行，硬截止优先 |
| 自定义事件或 webhook | 已提交的事件和结果保留。未确认的事件由生产者重投相同 eventId | 接收端离线时无法接收一次性通知。独立 webhook 进程也需重新启动 |
| 会话投递 | 已就绪回执等待原宿主领取。开始交付后失联且无法确认的记录转人工核实 | 原会话被删除、工作区或凭据身份已改变时不转给其他会话 |

先用 `openskydive background status` 查看是否已启用登录服务，这一步不会启动调度器。用 `openskydive task health` 连接或按需拉起服务。CLI 任务可接着用 `task status TASK_ID` 和 `task history TASK_ID` 查看。MCP 或插件任务从原工作区或会话查询。修改连接器配置导致身份指纹变化时会暂停并要求核实。

首次使用按需启动每用户的独立服务。路径为 `~/Library/Application Support/OpenSkydive/Scheduler`，测试可用 OPENSKYDIVE_SCHEDULER_DIR 指向独立私有目录。Unix socket 使用 Node/libuv 的系统事件机制。独立 worker 写 SQLite WAL，按到期索引设置一个最近闹钟。发生服务重启时重读状态、订阅和未确认的投递。

需要随登录启动时，先 `openskydive background preview`，再显式 `background enable`。用 `background status` 查看，`background disable` 解除登录服务。安装路径需稳定。默认不会注册登录项。没有登录服务时，进程崩溃后下次连接会启动恢复。电脑睡眠和关机期间无法保证准点执行。App 收到 macOS 唤醒或时钟变化通知会补查，独立服务在有定时任务时至多每 60 秒重新评估最近的到期时间。无须持续截图、保留模型请求或持有桌面锁。

数据库包含任务摘要、回执和检查点。检查点限 2048 个 JSON 字符，只保存无敏感信息的业务标识和已经确认的事实。私有目录防止其他 OS 用户访问，同一系统账号下的本地代码属于信任边界。不要给不可信脚本访问该目录或连接器配置的权限。
