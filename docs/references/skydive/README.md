# Skydive 客户端代码参考

[功能对照](../README.md) · [逆向分析](original.md) · [证据摘录](evidence.txt) · [重点类型](live-fields.txt) · [字段清单](fields.txt) · [版本与校验值](build.json) · [Swift 分支还原](BranchStudy.swift)

## 代码在哪里

本机版本 `26.1217.1002610`。直接打开本目录下的 `local/README.md`，按取帧、音频、输入、编码和历史恢复等 16 个观察点，跳到 13 段完整的函数地址区间。另有下列三份完整 ARM64 `__TEXT,__text` 反汇编。目录中不存登录信息、用户会话、应用数据库、网络流量或可执行安装包。

| 本地文件 | 范围 | 4 字节位置数 | 段内函数入口数 | 保留为原始字值等标记数 |
| --- | --- | ---: | ---: | ---: |
| `local/Skydive.asm` | 主程序 | 3,428,281 | 76,495 | 556 |
| `local/SkydiveHelper.asm` | 辅助程序 | 31,655 | 833 | 0 |
| `local/LiveKitWebRTC.asm` | 随包的第三方通信框架 | 2,523,692 | 25,413 | 8,922 |

每份同名 `.tsv` 列出起点、下一入口或段末尾、汇编首行、文件起止字节偏移。区间右端不包含在内。入口取自 LC_FUNCTION_STARTS，可能包含编译器生成的跳板、闭包和泛型特化。相邻入口间的内容可能含内联数据，不能据此计算原始 Swift 方法数量。`.long` 等仍保留原始值。这里的完整性指三个代码段逐地址覆盖，不表示所有指令意义、数据段、签名、原生方法体和服务端行为已还原。

**可直接读取的源码**　安装包中的 `BlossomSurface.metal`、`DockMotionBlur.metal` 已原样放入 local，均用于渲染。`Skydive.objc.txt` 为主程序的 Objective-C 元数据。主程序和 Helper 未见原始 Swift 文件、源映射或可用的 DWARF 编译单元。二进制中残留的文件名不包含对应的源码。未能从安装包取得服务端模型、提示词全貌和服务端记忆算法。

**仓库边界**　约 201 MiB 的派生文件及两份上游渲染源码放在本机 docs 目录的 local 子目录，受本目录 .gitignore 排除。文档、证据索引、解析工具与独立还原代码可以随仓库保留。在另一台机器上需要同版本安装包才能重新生成完整汇编。不要将这些文件加入产品构建。

## 先读哪些函数

| 想确认的行为 | 关注地址 | 结论边界 |
| --- | --- | --- |
| 麦克风恢复后是否会读到旧音频 | `0x100082dc8` | 该分支比较静音状态及样本时间。未确定语音活动检测阈值 |
| 何时请求新画面 | `0x10008c3e8`、`0x10008c8f0`、`0x10008cfd4`、`0x100095d88` | 设置、更新、消费取帧状态。调用参数与具体送模帧率仍需实测 |
| 中途改口后是否检查旧指令 | `0x1003620bc` → `0x1002918b8` | 可见带锁的版本比较和两个状态字节。不能只凭字段推导所有触发点 |
| 换屏、标注后为何需要重看 | `0x10042cec8`、`0x100a49ad4`、`0x100a63b18` | 可定位到相关日志或提示。出现提示语不能证明每条路径都执行 |
| 编码关键帧如何区分 | `0x10075833c`、`0x1007584d8` | 单独使用 VideoToolbox 编码参数，和感知侧的请求下一帧分开 |
| 如何处理历史版本冲突 | `0x100459a7c`、`0x100b66b28` | 冲突与恢复失败处理点。不能据此得出任务默认保留天数 |

[BranchStudy.swift](BranchStudy.swift)把取帧时间计算、指令版本比较、麦克风时间过滤三处条件改写成可单独运行的 Swift。保留未知字段的偏移名，使用合成测试值。没有恢复整个类型、线程模型、异步调度或调用链。测试通过只能说明还原版本满足列出的条件。

## 本机复核

以下命令在本目录运行，需要 macOS 开发工具和 Python 3。脚本只读取安装包和本目录，既不启动 Skydive，也不附加到运行中的进程。

```sh
# 已有 local 时直接验证。首次生成核对版本和三个 UUID。
if ! test -d local; then python3 inspect_app.py build; fi
python3 inspect_app.py verify
python3 fields.py | cmp - fields.txt
python3 inspect_app.py show 0x1002918b8
python3 inspect_app.py show 0x1000015b0 --binary SkydiveHelper
python3 inspect_app.py show 0x1540 --binary LiveKitWebRTC
xcrun swift BranchStudy.swift
```

[提取工具](inspect_app.py)从默认安装位置 `~/.codex/skydive/Skydive.app` 读取代码段，可通过 `build --app /path/to/Skydive.app` 指定同版本包。build 验证每个地址连续，verify 复核文件校验值、各索引区间及 122 行证据，excerpts 重新生成本地导航。不同工具链的反汇编文本可能不同，出现差异时保留旧快照并核对原因。[字段工具](fields.py)针对默认安装位置的 Swift 反射布局，仅输出指定模块中带可辨认字段的记录，当前得到 686 条。

**独立对照**　[probe.mjs](probe.mjs) 和 [results.json](results.json) 测量的是我们自己的代码。默认 `node probe.mjs` 只检查 Core 的摘要隔离。可用 `LIVE_REFERENCE_HOST` 指向受信任的宿主仓库根目录，加载其中的 `agent/duplex.mjs` 和 `agent/plans.mjs` 做语音、取消和提示实验。加 `--qwen` 才调用已下载的本机模型做分类。数据不能作为 Skydive 的实际性能。
