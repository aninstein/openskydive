# Freefall 源码与接入对照

[总设计](../../live-collaboration.md) · [重构清单](../../live-refactor.md) · [双方设计对照](../README.md) · [源码归档](freefall-sources.tar.gz) · [MIT 许可](LICENSE) · [版本清单](manifest.json) · [变更的 45 个路径](changes.tsv)

## 先看哪一个版本

本目录保留 [NOTICE](../../../NOTICE.md) 中实际引用的两个版本，包括原项目的 Swift 客户端、Python 服务、其他平台客户端、协议、测试、文档和资源。按固定提交查阅，不随主分支漂移。归档只供阅读，不参与 OpenSkydive 运行。

| 上游提交 | 解包后的根目录 | 文件数 | 用途 |
| --- | --- | ---: | --- |
| [8fc22dd](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a) | `local/8fc22dd/` | 763 | 核对 0.3.0 引入的原生组件 |
| [67d3757](https://github.com/walidboulanouar/freefall/tree/67d375713405aab12cea4bc5eadab121d822af71) | `local/67d3757/` | 770 | 核对 ElementContext 的来源，阅读下列调用路径 |

本机两份目录均已展开。直接打开 `local/README.md` 可离线点击每条路径进入源码。归档中相同文件去重，[展开工具](sources.py)把它们恢复为互不影响的独立文件，逐份核对文件数与 Git 树标识。已存在目录时核对原始源码树并刷新本地导航，不覆盖源码改动。解包目录不纳入 Git。没有执行上游安装脚本，也未启动其服务。

```sh
cd docs/references/freefall
python3 sources.py expand
python3 sources.py verify
```

## 按问题读代码

表中链接指向固定提交。离线阅读时在 `local/67d3757/` 下打开同名路径。`FreefallClient` 和 `FreefallCore` 在 `app/Sources/` 下，Python 模块在 `src/freefall/` 下。数字为该版本代码行。

| 问题 | 首先打开 | 继续追踪 | 对本项目的决定 |
| --- | --- | --- | --- |
| 静屏如何获得新的证据 | [Capture.swift 551–615](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/Capture.swift#L551-L615) | [FrameGate.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/FrameGate.swift) | 区分画面变化、心跳与无回调时补拍。沿用变化检测，动作后仍按输入完成时间验收 |
| 如何关联控件与图片 | [ClientSession.sendFrame 701–779](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/ClientSession.swift#L701-L779) | [ElementTable.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/ElementTable.swift)、[elements.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/elements.py) | 帧号绑定坐标映射和表，后台一次读取一张、只保留最新等待者。复用表前增加业务页及弹层检查 |
| 按键、鼠标和人接管 | [InputTap.swift 22–100](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/InputTap.swift#L22-L100) | [Safety.swift 126–155](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/Safety.swift#L126-L155)、[ClientSession.halt 1348–1389](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/ClientSession.swift#L1348-L1389) | 只读监听、过滤自发事件、区分普通中断与全停。撤销资格先于通知规划端 |
| 如何派发和释放 | [EventPlan.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/EventPlan.swift) | [Executor.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/Executor.swift)、[ClientSession.pump](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/ClientSession.swift#L1206-L1327) | 借鉴按住状态与去重。总方案要求一个手势一条命令，禁止跨请求持键，也不能在用户接管时把指针拉回 |
| Live 模型多久看一次屏幕 | [LiveAgent.frame_gap 与 _frames](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/agent.py#L348-L425) | [后端契约](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/base.py)、[后端选择](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/resolve.py) | 采集、模型送帧和动作后观察采用独立预算。模型只看必要帧 |
| 用户说话怎样停旧工具 | [LiveAgent._on_event](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/agent.py#L450-L528) | [_barge_in 与 _spoken_stop](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/agent.py#L529-L559)、[Session.stop](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/server/session.py#L1662) | 停止播放、取消工具、撤销系统输入各有回执。服务端取消不能代替本机让权 |
| 插话时如何安排任务 | [LiveAgent.tool_task](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/agent.py#L765-L801) | [Session.start](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/server/session.py#L1096)、[TaskStore](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/tasks/__init__.py) | 将添加待办、委托执行、停止与查询分开。我们还需依赖关系、用户禁令传递和版本化编辑 |
| 最近任务、偏好和应用规则 | [Memory.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/Memory.swift) | [AppNotes.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/AppNotes.swift)、[app_notes.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/app_notes.py) | 将任务内引用、明确偏好和特定应用规则隔离。不得把历史正文直接当授权 |
| 从成功操作学路线 | [Recording.acknowledge 和 candidate](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/tasks/routines.py#L156-L196) | [Step.resolve](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/tasks/routines.py#L105-L123)、[_replay](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/server/routines.py#L77-L137) | 只学可重定位的意图与参数来源。下一次重新取表并验证实际效果。真人示范另有明确开关 |
| 普通规划和实时模型的边界 | [brain/loop.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/brain/loop.py)、[声学切句](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/audio/utterance.py) | [会话收发](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/server/dispatch.py)、[协议](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/protocol/README.md)、[JSON Schema](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/protocol/freefall-protocol.v1.json) | 借鉴事件分型和兼容测试。保留自己的桥、宿主和命令校验，不新增第二个桌面控制服务 |

### 容易误读的四处

1. **采集频率不等于模型收到的帧率。** 客户端 FrameGate 默认按 256 × 160 亮度网格比较，变化超过阈值 6 才报告变化区域。静止心跳默认 1 秒。Python LiveAgent 另有空闲、忙碌和动作后三档节奏。构造参数默认空闲间隔 3 秒，近期工具活动窗口 4 秒，动作后的加速窗口 2 秒。实际间隔取决于后端 max_fps 和 burst_fps。仅支持裁剪的后端在具备上一帧且变化比例小于 0.3 时使用变化区域。以上不是 Skydive 参数。
2. **没有判旧不等于画面有效。** [FrameHistory.isStale](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallCore/Safety.swift#L221-L246) 找不到基帧时返回 false。在默认配置里，超过 1500 ms、有后续帧才继续判断区域，目标半径默认 48 像素。心跳空矩形与未知区域含义不同。本项目对缺失基帧、跨页或跨屏强制重新观察。
3. **上游主动打断与停止词的范围不同。** 全双工插话路径会取消运行中的工具并按播放状态通知丢弃声音。独立停止词还会停止会话中的工作并暂时拒绝新工具。委托任务使用 `user=False`，模型生成的委托文字不能变成用户记忆。我们保留原始用户范围和节点版本，在原生输入边界再检查一次。
4. **记忆和流程复用各有条件。** MemoryStore 的默认上限为 12 条任务、12 条偏好、单条 200 字符和总上下文 1500 字符。Routine 录制排除无明确焦点的普通打字，搜索参数引用请求中的词序，无法可靠复用的步骤交回规划。它不能证明连续跨页理解、真实业务结果或新任务授权。

## 与已编入 OpenSkydive 的七个文件对照

| 本地文件 | 核对结果 | 重构时怎么处理 |
| --- | --- | --- |
| [FrameGate.swift](../../../native/Freefall/FrameGate.swift)、[OnDeviceSpeech.swift](../../../native/Freefall/OnDeviceSpeech.swift) | 与两版 FreefallClient 对应文件逐字节一致 | 保留原文件，采样调度与语音策略放在外层 |
| [OpenTarget.swift](../../../native/Freefall/OpenTarget.swift)、[SeenCommands.swift](../../../native/Freefall/SeenCommands.swift)、[ElementContext.swift](../../../native/Freefall/ElementContext.swift) | 与两版 FreefallCore 对应文件逐字节一致 | 保留目标解析、去重与元素上下文。引入来源仍以 NOTICE 为准 |
| [ElementCheck.swift](../../../native/Freefall/ElementCheck.swift) | 内容为两版 ElementTable.swift 的连续片段 | 保留比较函数，额外检查可用状态、焦点和业务对象 |
| [Safety.swift](../../../native/Freefall/Safety.swift) | [本地适配差异](safety.diff)包括事件标记、Esc 码和移除上游模式映射 | 继续复用纯判断。只读监听和实际让权由原生服务统一接入 |

**升级策略**　上游更新时先固定版本，核对许可、变更路径和原生接口，再跑[本项目验收](../../live-collaboration-tests.md)。不能覆盖本地 Safety 适配，也不把示例、Python 服务和云端模型配置引入安装包。协议测试参考 `tests/test_protocol_spec.py`，加速和打断参考 `tests/test_live_burst.py`、`tests/test_live_duplex.py`，画面恢复与路线复用参考 `tests/test_frame_hold_recovery.py`、`tests/test_routine_steps.py`。本次未执行上游测试。
