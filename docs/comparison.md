# 源码对比与设计取舍

本项目延续作者自己的 DSH Spacedive。以下三份仓库用于研究交互、执行协议和本地模型选择。对比分为两部分。第一部分看各模块具体负责什么，第二部分查找跨文件重复的源码片段。

## 当前的 Freefall 集成

[实时桌面执行](realtime.md)介绍主屏流、控件检查、接管、语音纠正和本机实测。下文的重复行统计是早期版本的数据，本次新增的 MIT 组件见 [NOTICE](../NOTICE.md)。

## 三种参考实现

| 参考项目和固定版本 | 查看过的主要模块 | 本项目的取舍 |
| --- | --- | --- |
| [howtomakeaname/dsh-skydive · 1788bc9](https://github.com/howtomakeaname/dsh-skydive/tree/1788bc95076e26d1310ba52003e9cdcbcddc8fcd) | [工具入口](https://github.com/howtomakeaname/dsh-skydive/blob/1788bc95076e26d1310ba52003e9cdcbcddc8fcd/src/plugin.js)、窗口连接、快照复用、流式指令、表单编译和执行 | 参考其减少工具往返的思路。OpenSkydive 通过 Node 子进程与 Swift 助手传递 JSON，保留本机确认栏。没有引入其后台窗口选择器、表单 DSL 或表格编辑器。 |
| [walidboulanouar/freefall · 8fc22dd](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a) | [本地模型选择](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/first_model.py)、命令解析、模型循环、SQLite 任务存储、动作录制和快捷键 | 沿用 Qwen3-VL 4B 选型。OpenSkydive 在本机启动隔离的 Ollama 进程，模型每轮给出一个结构化动作。助手用单执行器、两档时间和步数上限、独立版 SQLite 和兼容版 JSON 管理任务。 |
| [nafisfaysal/OpenSkydive · 19fe574](https://github.com/nafisfaysal/OpenSkydive/tree/19fe5746dcef0e3807832d751f99ca3d62f86625) | [Agent](https://github.com/nafisfaysal/OpenSkydive/blob/19fe5746dcef0e3807832d751f99ca3d62f86625/Sources/OpenSkydive/Agent.swift)、Session、WindowController、Canopy、PanelView、Planning、Safety、ExactLabel | 同样使用 macOS 原生框架。这里把浮动助手和可搜索的任务管理页分开，SwiftUI 只展示队列和发出控制事件。执行预算、优先级、回执与异常恢复在 Node 中，独立于 DSH 会话。示例通过 JavaScriptCore 演算图形。 |

## 四条具体执行路径

1. **调用桌面。** dsh-skydive 的 `connection.js` 获取 DSH 的应用和窗口句柄。`snapshot.js` 可在特定条件下复用辅助功能快照。这里的 [Service.swift](../native/Service.swift) 为每次观察创建一次性 frame，并在操作前检查前台应用、窗口和屏幕。普通桌面输入会占用系统光标。
2. **实时规划。** Freefall 的 `commands.py` 接受逐行命令，dsh-skydive 的 `stream.js` 也支持逐行派发。这里的 [flow.mjs](../src/flow.mjs) 按完整 JSON 数组切分 DSH 输出，验证动作类型，用最新控件名称解析位置。[local.mjs](../src/local.mjs) 走另一条路径，每次只请求一个动作并重新观察。
3. **交接与任务调度。** nafisfaysal/OpenSkydive 的 `Session.swift` 协调语音、用户核准和当前执行。Freefall 的 `tasks/__init__.py` 使用 SQLite 保存任务与记录。这里的 [tasks.mjs](../src/tasks.mjs) 让短任务优先，但最多连续运行三个短任务后就给等待的长任务一次机会。进程重启不恢复键鼠输入。
4. **桌面界面。** nafisfaysal/OpenSkydive 的 `Canopy.swift` 用紧凑和展开状态表达交互阶段。这里的 [Assistant.swift](../native/Assistant.swift) 将任务入口、进度、停止操作放入可拖动的小窗，另有常规管理窗口。[Panel.swift](../native/Panel.swift) 专门处理当前桌面请求的授权、暂停和纠正。

## v0.4.0 的视觉执行

再次对照了上游的 [Agent](https://github.com/nafisfaysal/OpenSkydive/blob/main/Sources/OpenSkydive/Agent.swift)、[Planning](https://github.com/nafisfaysal/OpenSkydive/blob/main/Sources/OpenSkydive/Planning.swift)、[Session](https://github.com/nafisfaysal/OpenSkydive/blob/main/Sources/OpenSkydive/Session.swift) 和 [Canopy](https://github.com/nafisfaysal/OpenSkydive/blob/main/Sources/OpenSkydive/Canopy.swift)。本项目的 [视觉循环](../src/local.mjs) 在每次观察中给可见目标临时编号，结合最近的操作结果重新规划。[目标定位](../src/vision.mjs) 负责处理当前编号、同名控件和重复动作。固定工具需要从纸飞机面板明确选择。[运行小窗](../native/Panel.swift) 在任务运行时显示目标和进度，结束时由助手进程释放。下文的重复片段统计针对先前标注的版本。

## DSH 内嵌助手

对比了 [Shinarin/dsh-pet](https://github.com/Shinarin/dsh-pet) 的会话浮层、[wjk-dot/dsh-desktop-pet](https://github.com/wjk-dot/dsh-desktop-pet) 的独立伴侣以及 [ysyyhhh/dsh-pet](https://github.com/ysyyhhh/dsh-pet/tree/a17346b9c41efb4220f387216008928bba652e0e/src/core) 的无界面状态机。选择第三个项目的四个核心源码文件，保留原始 MIT 授权。纸飞机由队列事件驱动，集成在 DSH 的 `conversation.input.right` 扩展位。该模块是明确的代码复用，下面的重复检查只比较三份 Skydive 参考仓库。

## 重复片段检查

本次扫描包含项目内 48 个源码文件，覆盖原生代码、插件、测试、示例、脚本以及内嵌的语音和桌宠模块。遍历参考仓库支持的源码扩展名，跳过依赖、构建目录和符号链接。脚本不下载代码。

| 参考仓库 | 扫描源码文件 | 相同的连续 6 行片段 | 相同的连续 50 个词法单元片段 |
| --- | ---: | ---: | ---: |
| howtomakeaname/dsh-skydive | 80 | 0 | 0 |
| walidboulanouar/freefall | 640 | 95 | 683 |
| nafisfaysal/OpenSkydive | 71 | 0 | 0 |

0.3.1 的 Freefall 匹配全部位于明确引入的 [OnDeviceSpeech.swift](../native/Freefall/OnDeviceSpeech.swift)，该文件与上游逐字节相同，附 [MIT 许可](../native/Freefall/LICENSE)。语音输入层使用该模块的本机能力检查、授权和请求工厂，在此基础上实现逐句收音和任务指令。其余文件未检出上述长度的相同片段。

0.1.0 初次扫描时，Freefall 有 57 个重叠的 50 单元片段，nafisfaysal/OpenSkydive 有 210 个。逐项定位后，全部来自同一类 macOS 美式键位数值映射，涉及 `Keys.swift`、`keys.py` 和 `Safety.swift`。现有 [Input.swift](../native/Input.swift) 直接使用系统 SDK 的 `kVK_ANSI_*`、`kVK_Return` 等命名常量，便于核对物理键和特殊键。上表为新增语音模块后的复测结果。

扫描按文件切分，移除空行、部分整行注释，压缩行内空白，使用正则近似拆分词法单元，再对两种长度的滑动窗口做集合交集。这里的数字是唯一匹配片段数量。它们无法证明实现完全独立，也不衡量语义、架构或 UI 的相似性。项目明确使用的第三方代码见 [来源声明](../NOTICE.md)，包括 MIT 许可的语音组件。

### 本地复现

将三个项目检出到上表的提交，在 OpenSkydive 源码目录运行以下命令。脚本会打印每个仓库的实际提交、文件数、唯一片段数和匹配位置。

```sh
python3 scripts/compare.py ../dsh-skydive ../freefall ../OpenSkydive
```
