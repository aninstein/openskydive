# Skydive 与 Freefall 对照索引

[设计入口](../README.md) · [总方案](../live-collaboration.md) · [重构清单](../live-refactor.md) · [联合验收](../live-collaboration-tests.md)

| 资料 | 怎么看 | 证据级别 |
| --- | --- | --- |
| [Skydive 本地代码导航说明](skydive/README.md) | 本机打开 `skydive/local/README.md`，按功能查看主程序、辅助程序和通信框架的完整反汇编及函数区间 | 固定构建的二进制证据。字段能证明结构，分支能证明局部条件 |
| [Skydive 逆向结论](skydive/original.md) | 同时对照[指令摘录](skydive/evidence.txt)、[字段](skydive/fields.txt)和[独立 Swift 还原](skydive/BranchStudy.swift) | 解释与还原都标注了无法确认的部分。没有原始 Swift 工程或服务端源码 |
| [Freefall 源码导航](freefall/README.md) | 本机从 `freefall/local/67d3757/` 阅读，另有 [8fc22dd 与 67d3757 双版本归档](freefall/freefall-sources.tar.gz) | 固定提交的上游源码，含许可、协议和测试。与 OpenSkydive 实际复用的七个 Swift 文件分开 |
| [OpenSkydive 离屏对照](skydive/results.json) | [探针](skydive/probe.mjs)和[现有测试](../live-collaboration-tests.md) | 模拟输入及本机分类。不能作为原版速度或实机操作的证明 |

## 设计决策从哪里来

| 问题 | Skydive 线索 | Freefall 可读实现 | OpenSkydive 的落点 |
| --- | --- | --- | --- |
| 如何在动作后尽快看清结果 | latest、modelCadence、forceNextFrame | Capture、FrameGate、LiveAgent.frame_gap | [关键帧和页面状态](../live-collaboration.md#page)，以动作结束后的新证据验收 |
| 谁能动鼠标和键盘 | PointerState、InputGuard、heldButtons | InputTap、InputArbiter、ClientSession.halt | [本机让权](../live-collaboration.md#control)，先撤销再清理，拒绝旧版本 |
| 组合手势如何中断 | 输入范围、按住状态和冲突释放字段 | EventPlan、Executor、SeenCommands | [组合手势规范](../keyboard-mouse-gestures.md)，单手势独占，全程可让出 |
| 插话后还记得原任务吗 | steeringRevision、TaskStateCheckpoint、HistoryPageRequest | _barge_in、tool_task、TaskStore | [语音多任务](../live-collaboration.md#voice)，丢弃旧命令，保留计划与未决回执 |
| 如何学会和复用 | 元素树版本及历史结构，示范算法未知 | ElementTable、MemoryStore、Recording、Routine | [示教](../live-collaboration.md#teaching)和[记忆](../live-collaboration.md#memory)，重找目标、验证后晋升 |
| 本地模型如何升级 | 媒体通道与采集、编码状态分离 | LiveBackend、LiveAgent、Session | [模型适配](../live-refactor.md#models)，模型提供观察与提议，保留本地停机和审查 |

**冲突处理**　代码事实以固定版本为准。我们采用的交互约束以总设计为准，动作字段与具体应用回执以组合手势规范为准。上游某项默认开启，不能直接推导出本项目应当开启。
