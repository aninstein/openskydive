# OpenSkydive 文档导航

先看 **[通用界面执行与三套源码对照](general-ui-execution.md)** 和 **[V3 实施与验证记录](live-v3-status.md)**，设计见 [实时协作重构方案 V3](live-refactor-v3.md)，配套[上一轮复盘与 22 项验收](live-refactor-retrospective.md)、[LiveKit 和 UFO² 源码取舍](live-refactor-sources.md)。现状查 [CLI / MCP 落地记录](live-v2-status.md)和[验收记录](live-collaboration-tests.md#inventory)。原有[架构与功能](capability-inventory.md)、[总设计](live-collaboration.md)、[P0–P5 清单](live-refactor.md#stages)保留作对照。

## 实时协作设计

[Mac 本地动作、模型卸载与 MiniSkydive 调研](mac-local-motor.md) 包含实际执行结果和已知限制。

[原始需求到原子操作的动态规划](atomic-planning.md) 说明主规划提示词、页面变化后的调整和验收方法。

| 要回答的问题 | 主文档 | 配套证据 |
| --- | --- | --- |
| 一句话如何拆成能停、能验、能接着做的操作 | [原子操作与逐步核验](live-refactor-v3.md#atomic) | [任务调度首页](live-refactor-v3.md#home) · [历史反例](live-execution-review.md#atomic-actions) |
| 如何明确退出 OpenSkydive，怎样直接操作 Codex | [用户控制与目标应用](live-refactor-v3.md#self-codex) | [直接操作和交接的区别](host-window-handoff.md) |
| 连续口令怎样更新待办，已完成的操作怎样撤回 | [输入与任务双窗口（评审稿）](live-execution.md) | [整窗合并](live-execution.md#window-merge) · [已投递与未投递](live-execution.md#delivery-state) · [节点 4–19 推演](live-execution.md#task-example) · [独立任务日志](live-execution.md#task-log) · [施工与验收](live-execution.md#delivery) |
| 什么任务需要宿主判断，结果怎样写回原计划 | [按能力和用户要求分流](complex-task-handoff.md#routing) · [交回结果与改口](complex-task-handoff.md#refactor) | [插件如何要求调用模型必填任务来源](task-origin.md) · [三宿主鼠标操作与原文校验](host-window-handoff.md) · [新会话实测](benchmarks/host-conversations.md) |
| 谁能动鼠标，人插话后还剩哪些事 | [总设计和订单场景](live-collaboration.md) | [任务改派与恢复](live-refactor.md) |
| 如何听电脑提示音，同时允许人插话接管 | [系统声音与麦克风](live-collaboration.md#audio) | [接入方案](live-refactor.md#audio) · [音频验收](live-collaboration-tests.md#audio) |
| 如何按住 ⌘ 点击方法、组合拖动并验证结果 | [组合手势规范](keyboard-mouse-gestures.md) | [跨电脑快捷键与已测范围](keyboard-mouse.md) |
| 如何跟踪页面、滚动后认出同一条、接入 Live 模型 | [页面连续性与关键帧](live-collaboration.md#page) | [模型适配与降级](live-refactor.md#models) |
| 如何开启「手把手教 AI」，什么可以长期保存 | [示教](live-collaboration.md#teaching) · [记忆写入](live-collaboration.md#memory) | [学习策略的历史取舍](visual-response-design.md) · [实测](visual-response-results.md) |
| 学完怎样记住，下次怎样找回，何时生成 Skill | [记忆与学习架构（评审稿）](live-agent-memory.md) | [代码复用与改造](live-agent-memory.md#changes) · [场景推演](live-agent-memory.md#cases) · [验收方案](live-agent-memory.md#review) |
| 分几步改，哪些旧能力退出 | [V3 迁移与回退](live-refactor-v3.md#rollout) · [历史文件级改动](live-refactor.md) | [场景 A–D、手势 G01–G08、故障与发布门槛](live-collaboration-tests.md) |
| 设计参考来自哪里 | [Skydive 与 Freefall 对照](references/README.md) | [Skydive 反汇编与还原边界](references/skydive/README.md) · [Freefall 源码与版本核验](references/freefall/README.md) |

## 架构与专项设计

- [产品与工程方案](plan.md) · [宿主 Agent 分工](agent-architecture.md) · [源码对比与取舍](comparison.md)
- [多屏感知与操作](multi-display.md) · [浮窗交互设计](floating-panel.md) · [长任务休眠与唤醒](long-running-tasks.md)

## 当前功能

- [CLI 与 MCP](cli.md) · [本机实时执行](realtime.md) · [把操作交给主 Agent](agent-workflows.md) · [宿主插件](plugins.md)
- [悬浮窗操作](window-states.md) · [桌面讲解与画板](screen-ink.md) · [长任务与定时](tasks.md)
- [DSH 使用指南](guide.md) · [兼容性](compat.md) · [演示](demos.md) · [英语入口](README.en.md)

## 测试与发布

[操作验收题](benchmarks.md) · [长任务验收记录](benchmarks/long-tasks.md) · [构建与发布](releasing.md)

**文档约定**　总设计定义用户能观察到的行为，专项规范定义动作字段和验收条件，重构清单定义模块边界与迁移。变更关键约束时同步修改对应测试。历史实验保留当时版本和测试条件，不能用旧测试证明新安装包已经具备能力。
