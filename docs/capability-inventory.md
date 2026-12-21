# OpenSkydive 架构与主要功能

[总设计](live-collaboration.md) · [重构清单](live-refactor.md) · [验收场景](live-collaboration-tests.md#inventory)

## 架构总览

宿主理解用户的目标，Core 组织任务和观察，执行器在授权范围内操作。下图展示重构方向，表格指向已有实现。跨入口统一让权、跨页短记忆和持续音视频模型仍需分阶段接通。

```mermaid
flowchart TD
  H["用户 · 浮窗 / 语音 / CLI / MCP / DSH"] --> T["任务编排 · 目标、范围、顺序"]
  T --> P["感知与规划 · 屏幕、网页、声音"]
  M["本地模型 / 已授权的在线模型"] --> P
  P --> G["核对权限、当前页面和控制权"]
  H -->|打断或接管| G
  G -->|允许执行| X["原生键鼠 / 隔离浏览器 / 实时控制"]
  X --> V["读取新状态，核对结果"]
  V -->|尚未完成| P
  V -->|需要等待| W["后台调度"]
  W -->|回到原任务| T
  V -->|完成或待核对| R["结果卡片与任务记录"]
```

## 一次任务怎样执行

以「把左屏的订单号填到右屏表单，先别提交」为例。

1. **接收任务。** 保留来源屏、目标屏和只填写的限制。
2. **看清现场。** 从左屏读取明确的订单号，切到右屏重新找同名空输入框。
3. **执行并核对。** 检查焦点和控制权，填写后回读。只有内容一致才报告「已填写，未提交」。
4. **中途有人接手。** 先停手。交还后重看输入框，已填对就跳过，内容不同则请人核对。

## 主要功能 → 代码 → 解说

| 功能 | 代码入口 | 解说 |
| --- | --- | --- |
| CLI、MCP、DSH 与插件 | [CLI](../src/cli.mjs) · [MCP](../src/mcp.mjs) · [DSH](../src/dsh.mjs) · [安装](../src/install.mjs) | 复用执行能力，保留各入口的权限、会话归属和一次性协作授权。 |
| 浮窗和人机接管 | [面板](../native/Panel.swift) · [输入监听](../native/Freefall/Safety.swift) | 保留草稿、进度、暂停、纠正和停止。人接管时优先停止旧动作。 |
| 工作流与多任务 | [规划](../src/workflow.mjs) · [队列](../src/tasks.mjs) | 把目标分成可核对的步骤。插队时保留原进度和未确认结果。 |
| 页面识别与连续观察 | [采集](../native/LiveScreen.swift) · [感知](../src/perception.mjs) · [视频](../src/video.mjs) | 结合控件、OCR 和变化帧读页面。历史帧帮助理解，操作前核对当前画面。 |
| 应用导航与多屏 | [桌面地图](../native/DesktopMap.swift) · [跨屏](../native/DisplayTransfer.swift) | 保留 Dock、应用搜索、选屏、锁屏和跨屏填写，按指定路径操作。 |
| 键鼠和快捷键 | [输入](../native/Input.swift) · [键位](../src/navigation-keys.mjs) | 支持组合点击、拖动、连续按键与应用改键。中断时只释放 AI 持有的输入。 |
| 网页和表单 | [隔离浏览器](../src/browser.mjs) · [网页结构](../src/web-map.mjs) · [搜索](../src/web-task.mjs) | 保留独立浏览器、可见页面搜索、区域滚动和填表回读。用户指定鼠标时遵守该限制。 |
| 私信与快捷任务 | [消息](../src/message.mjs) · [快捷任务](../src/routines.mjs) | 区分草稿与发送，保留显式创建文档和行情查询。写入结果不明时先查，避免重复。 |
| 语音与系统听音 | [听写](../native/StreamingVoice.swift) · [朗读](../native/SpeechOutput.swift) · [系统音频](../src/audio.mjs) | 麦克风接收指令，系统声音提供提示音和音高。两路独立授权，旁白不触发新任务。 |
| 实时运动与听音控制 | [运动](../src/motion-auto.mjs) · [视觉](../src/visual-control.mjs) · [听音](../src/sound-control.mjs) | 保留本机跟随、匹配、拖动、长按和听音落键。每个动作无需等待大模型。 |
| 标注、画板与双向教学 | [标注](../native/Annotation.swift) · [画板](../src/board.mjs) · [教学](../src/tutorial.mjs) · [示范](../src/learning.mjs) | AI 能指位置、画图、配旁白，人也能示范。标注和画板编辑不计为业务操作。 |
| 短记忆与策略复用 | [导航学习](../src/navigation-learning.mjs) · [导航库](../src/navigation-store.mjs) · [旧执行器](../src/visual-executor.mjs) | 当页事实随现场更新。旧策略保留查询，复用前重新核对。个人长期记忆由宿主管理。 |
| 长任务、定时与事件 | [调度](../src/scheduler/runtime.mjs) · [唤醒](../src/scheduler/host.mjs) | 等待时释放桌面，定时或事件到达后复核结果，回到原任务，不自动抢回鼠标。 |
| 模型与推理引擎 | [模型管理](../src/model-manager.mjs) · [引擎](../src/engine-plugins.mjs) · [在线审查](../native/ActionReview.swift) | 保留下载、校验、切换和本地推理。未来 Live 模型按实测能力接入，不自动扩大共享。 |
| 结果、日志与评测 | [卡片](../src/result.mjs) · [日志](../src/journal.mjs) · [评测](../src/bench.mjs) | 展示文字、图表和证据，区分动作已发出、结果已核实与仍需人确认。保留禁日志选项。 |
| 宿主扩展与分发 | [窗口接口](../native/WindowAPI.swift) · [运行环境](../runtime/execute.py) · [发布](../scripts/release.mjs) | 独立宿主按需接入对话、技能、账号与运行环境。基础包保持独立可用。 |

**重构取舍**　统一接管、取消和结果核对。保留专业执行器、原有入口、用户配置和历史数据。替换旧实现前，用相同任务验证结果、打断和回退。
