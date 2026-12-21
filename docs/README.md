# OpenSkydive 文档导航

先看[架构图、任务流程与主要功能](capability-inventory.md)。评审细节看[总设计](live-collaboration.md)，施工顺序看[P0–P5 重构清单](live-refactor.md#stages)，核对实测范围看[验收记录](live-collaboration-tests.md#inventory)。

## 实时协作设计

| 要回答的问题 | 主文档 | 配套证据 |
| --- | --- | --- |
| 谁能动鼠标，人插话后还剩哪些事 | [总设计和订单场景](live-collaboration.md) | [任务改派与恢复](live-refactor.md) |
| 如何听电脑提示音，同时允许人插话接管 | [系统声音与麦克风](live-collaboration.md#audio) | [接入方案](live-refactor.md#audio) · [音频验收](live-collaboration-tests.md#audio) |
| 如何按住 ⌘ 点击方法、组合拖动并验证结果 | [组合手势规范](keyboard-mouse-gestures.md) | [跨电脑快捷键与已测范围](keyboard-mouse.md) |
| 如何跟踪页面、滚动后认出同一条、接入 Live 模型 | [页面连续性与关键帧](live-collaboration.md#page) | [模型适配与降级](live-refactor.md#models) |
| 如何开启「手把手教 AI」，什么可以长期保存 | [示教](live-collaboration.md#teaching) · [记忆写入](live-collaboration.md#memory) | [学习策略的历史取舍](visual-response-design.md) · [实测](visual-response-results.md) |
| 分几步改，哪些旧能力退出 | [文件级改动与协议](live-refactor.md) | [场景 A–D、手势 G01–G08、故障与发布门槛](live-collaboration-tests.md) |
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
