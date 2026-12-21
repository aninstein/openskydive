# 原版 Skydive 的实时输入与记忆证据

版本 26.1217.1002610，ARM64，UUID E019DD73-15A3-34E9-A16D-E2254CE0B79A。此次重新提取 686 条应用相关类型记录，与[上一次记录](fields.txt)逐字节一致。[重点字段](live-fields.txt) · [指令摘录](evidence.txt) · [接入评审](../../live-collaboration.md)

以下来自对本机安装包的静态检查及本机数据库结构核对。没有拿到 Swift 方法源码，没有运行时注入、网络拦截或服务端推理代码。下面的分支描述和伪代码是按这版二进制归纳的，不是原作者源码。

## 1. 视频采集、送模、编码各自有状态

[OpenAI 的产品说明](https://openai.com/index/meet-skydive/)确认模型在操作期间仍能接收桌面视频，语音以音频流输入。实际编码选择、发送帧率和服务端消费帧率需要分开看。

- DesktopVideo 记录最新画面、最近一次接受时间、modelCadence、forceNextFrame、切屏等待与编码任务。ModelVideoCadence 包含 interval、earlyAllowance、nextTime。
- 在 0x100095d88 附近，两路浮点除法使用常量 1.0 和 0.5，并将结果存到 cadence。不能仅凭常量把两项都解释成某一个固定帧率。
- 0x10008c3e8 和 0x10008fc1c 两处会置位 forceNextFrame 并有条件地清空下次时间。0x10008cfd4 至 0x10008d034 可看到读取该标志、分支与清零。这支持「主动要求下一帧」的解释，不能断言每次点击都会走这条路径。
- 0x10008c6e4 至 0x10008c750 读取 latest、modelCadence、pulse、holdingDisplaySwitchFrames、holdingPicturesForReset 和 composerFocused。0x10008c888 起读取本机时钟。在 0x10008c8f0–0x10008c93c，可见带提前量和不带提前量的两条时间比较，以及更新时对过期时间的调整。
- 在另外一段编码逻辑中，0x10075833c 引用 VideoToolbox 的 ForceKeyFrame 选项，0x1007584d8 调用编码 API。不能把请求下一张观察图和请求视频编码关键帧视为同一个操作。

以下只表达时间比较和更新的一种还原，省略可选值布局和其他分支。allowEarly 是对调用参数最低位的描述名。

```text
如果没有待发送画面或当前处于切屏等待，暂不提交
若下次时间存在
    最早时刻 = 下次时间 − (允许提前时取提前量，否则取 0)
    若当前时刻更早，转入后续调度分支
    基准 = 下次时间
否则
    基准 = 当前时刻
下次时间 = max(基准, 当前时刻 − 提前量) + 间隔
```

对本地执行器有用的是延迟时跳过过时的时间点，并允许事件触发新观察。直接增加截图频率无法解决推理排队。

## 2. 动作如何关联画面

| 证据 | 可以确认或合理推断的能力 |
| --- | --- |
| SkydiveAppEvent.FrameTelemetry、Update 有 inputVideoCaptureNTPMilliseconds | 动作更新和视频帧都能携带输入视频的采集时间。尚不能断言所有动作必须带该值 |
| AppEventQueues.Action 含 receivedAt、display、steering、observation、stopGate、timingEntry | 待执行动作保存接收、显示器、用户修正和停止相关状态 |
| DesktopInput.InputGuard 含 capturedAt、beginAction、endAction、requireFreshPicture、isUninterrupted | 有针对动作开始、结束、画面新鲜度和中断的检查接口 |
| 0x1003620bc 读取 steeringRevision 并调用 0x1002918b8 | 被调函数在锁内检查 commandState，包含可选值及版本相等比较，结果用于分支 |
| 0x1003622cc、0x1003d43ac、0x10042cec8 | 可定位到跳过过期指令、用户改向打断、等待切屏时释放按住输入的诊断信息 |
| CommandCompletionTiming 包含 readyToStartMilliseconds、executionMilliseconds、readyAt、observedAt | 支持区分等待和执行耗时。没有由此测到原版实际 P95 |

原版有针对换屏或标注发生变化后重新观察的提示。结合可见的状态和分支，可合理判断其设计会处理动作到达时页面已经改变的情况。无法从这些证据得出固定过期毫秒数、完整命令队列算法或多步动作的并发度。

## 3. 语音与打断

0x100082db4–0x100082e00 的一条麦克风路径先读 modelMicrophone 和 microphoneMuted，再取 CMSampleBuffer.presentationTimeStamp，与 microphoneResumedAt 做大于等于比较。说明这条路径能过滤早于恢复时间的缓冲。DesktopAudio 另有 audioCleared、pendingAudioClear、audioSendingChanged，DirectAudioDevice 有 generation 和 pendingFrames。

UserInputInterruption 区分 pointer、keyboard、click。Observation 含 revision、capturedAt、nack、advertisedNackTimes。DesktopInput 维护按住的键和按钮。结合[公开的用户接管说明](https://openai.com/index/meet-skydive/)，建议把打断设计成独立于模型回答的本机控制路径。没有证据能从客户端还原服务端语音活动检测阈值或确定原版何时允许未说完的话产生动作。BlossomTiming 的声音参数属于界面动画相关类型，不据此推断模型的断句阈值。

## 4. 页面连续性与短期上下文

安装包中能读到这些 Swift 类型及成员。

| 类型 | 关键字段或枚举 | 意义 |
| --- | --- | --- |
| UIElementTreeRevision | lineageID、previousRevision、ids、changes、focusTree | 能表达同一棵树的前后版本与焦点子树 |
| UIElementRender | elementID、sourcePath、text、children | 页面可按结构和来源路径表示 |
| UIElementRenderDifference | oldRender、newRender，变化分为插入、更新、移除及不变 | 支持表达局部差异 |
| UIElementRenderTreeSnapshot.Render | id、text、detailText、parentIndex | 支持带父子关系的快照 |
| UIElementTreeTransformation | 合并文字兄弟节点、简化冗余层次、处理链接和标题 | 支持压缩界面结构 |
| SkydiveAppSession.Picture | ntp、observation、inspection | 可把图像关联到时间和观察状态 |

上述组件中有些位于共享 ComputerUseCore。它们证明客户端具备这些数据结构，不能证明 Skydive 每一轮都执行树差分、始终向服务端发送 AX 树，或用固定算法追踪滚动后的对象。连续视频本身也是连续性来源。设计建议应以 OpenSkydive 的对照试验验证。

## 5. 任务记忆和跨会话恢复

在本机应用支持目录下，使用 SQLite 的只读、immutable 模式核对 schema 和 user_version。仅查看表名及版本，没有读取任务、消息、文件、音频或画面内容。找到一个 v4 主任务库，包含 state、pending、tasks、files、file_task_refs、history_items、file_item_refs、history_blobs、history_session、rtc_reservation。以下字段语义还结合安装包内的建表语句、查询模板和反射记录。

- **当前进度。** state 有 revision、last_update_id、writer_epoch，pending 有 sequence、id、kind、accepted。TaskStateMutation 有 baseRevision 和 updateID。可用版本和更新标识处理重入与冲突。
- **任务与笔记。** TaskStateTask 记录任务编号、状态、请求来源和最后访问等。TaskMemoryLimits 显示每任务笔记数、每笔记字数和记忆字数约束。另有任务专属文件和共享笔记相关结构。安装包同时含 Legacy 和 v2 两套实现，不能把旧版笔记的上限当作当前配置。
- **历史。** 有历史类型、创建时间、过期时间、版本和文件引用。安装包中的一条更新语句仅接受更新的版本，且创建时间与类型需匹配。0x100459a7c 对应版本冲突处理信息。媒体附件结构存在不等于默认录屏或服务端保存原始媒体。
- **恢复。** TaskStateCheckpoint 包含 revision 与 lastUpdateID。HistoryPageRequest 有 originRevision、pageIndex 和 stream。PrimaryHistoryRestore 存在检查点、分页和完成状态。0x100b66b28 对应请求的任务状态版本未恢复的错误。可以合理推断它支持基于版本的恢复及分页补充上下文。不能推断断线后会自动重试已经发出的点击。
- **未知。** 没有直接证据确认跨任务偏好自动提取规则、向量检索、服务端上下文压缩算法、默认历史保留天数或每帧是否入库。不能从本地表名推断这些行为。

## 复核

从本目录执行下列命令。[完整反汇编与函数索引](README.md)在本机 local 子目录，按地址检索。另有 [运行探针](probe.mjs) 和 [原始测量](results.json)。这组探针测的是 OpenSkydive 与可选宿主，使用模拟的语音和原生回执。原始测量基于 Core 2f9162c 和宿主 c327273 加当时工作区改动。

```sh
python3 fields.py | cmp - fields.txt
exe="$HOME/.codex/skydive/Skydive.app/Contents/MacOS/Skydive"
xcrun dwarfdump --uuid "$exe"
xcrun llvm-objdump --macho --objc-meta-data "$exe" | grep -B1 -E 'modelCadence|forceNextFrame|microphoneResumedAt|steeringRevision'
xcrun llvm-objdump --macho --disassemble --no-show-raw-insn "$exe" | grep -E '^10008c9[0-3]|^1003620|^10075833c|^100082d[ef]'
node probe.mjs
# 可选，LIVE_REFERENCE_HOST 已指向受信任的宿主源码时才启用完整探针
if test -n "$LIVE_REFERENCE_HOST"; then node probe.mjs --qwen; fi
```
