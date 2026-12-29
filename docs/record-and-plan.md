# 文本模型、宿主任务与示范记忆

## 配置入口

在「模型管理 → 当前分工」分别选择 **文本理解** 和 **桌面视觉**。修改应用于新任务。

- 文本理解用于识别提交的意图、拆解任务和处理改口。可自动选择本机模型，也可指定已安装的文本模型或在线文本服务。只支持屏幕标注的模型会置灰。确定的快捷操作可直接执行。
- 选择在线文本模型会将提交的任务文本和规划规则发给该服务。保存的旧对话配置需要主动选用。画面、原始录音和本机记忆不随文本规划请求发送。
- 桌面视觉单独选择。在线视觉可能发送屏幕文字，允许传图的配置还会发送截图。使用本机文本模型不会自动关闭在线视觉。
- 「设置 → 语音设置」统一管理本机、豆包和 MOSS。连续语音和教学使用该选项，云端识别会在停顿后上传分段录音。语音转出的任务文本与键入文本走同一规划路径。

## 宿主下发和观察回传

以下命令在项目根目录运行。前两条只查看计划，最后一条仅做本机分析。

```sh
node src/cli.mjs workflow --from-agent codex '{"goal":"打开计算器","mode":"control","controllers":["quick"]}' --plan-only
node src/cli.mjs workflow --from-agent codex '{"goal":"点击星形图标","mode":"control"}' --plan-only
node src/cli.mjs analyze '{"goal":"核对日程是否创建","summary":"已填标题，尚未看见保存结果"}'
```

宿主可给定 controllers，省略时由规划器分配。去掉 `--plan-only` 会实际执行。CLI workflow 默认在本机使用模型，显式设置 `"configured":true` 后才采用界面选择的在线服务。MCP 使用 `op=analyze`、`goal` 和 `summary` 回传观察。分析返回 `analysis-only` 和 `completed=0`，不会替宿主操作或确认业务成功。

## 手把手教 AI

在空闲会话中把要示范的应用放到前台，点击「手把手教 AI」，边操作边解说，再点一次结束。请检查浮窗是否显示收音。示范绑定启动时的应用，跨应用操作请分开录。系统录屏和麦克风权限分别生效。

示范使用目标应用的实时画面流，每秒采样 5 次，保留画面变化的时间点、可获取的控件名、点击、显式示范的快捷键及语音转写。没有可回放的视频文件。按相邻操作的时间中点划分区间，将语音分配给重叠最多的区间。画面发生变化只能说明观察到了变化。结束时默认写入本机应用记忆，可在浮窗菜单取消记住。请勿示范敏感信息。

先查出教学记录 ID，再将指定记录导出到新的草稿目录。替换应用标识、关键词和 ID。

```sh
node src/cli.mjs live-memory search '{"bundle":"demo.lesson","goal":"筛选"}'
draft=$(mktemp -d)
node src/cli.mjs live-memory skill '{"bundle":"demo.lesson","id":"替换为记录ID"}' > "$draft/SKILL.md"
```

导出的是待核验的步骤草稿。检查识别结果、可变参数、操作前提、成功标志和敏感信息，再决定是否安装。导出不会自动安装或执行技能。

## 录制工具选型

| 场景 | 工具及用途 |
| --- | --- |
| 在 Mac 演示一次并生成技能 | [Record & Replay](https://learn.chatgpt.com/docs/extend/record-and-replay) 提供桌面录制和技能生成，入口取决于客户端功能可用性。 |
| 从已有视频提取步骤 | [video-to-skill](https://github.com/brenoepics/video-to-skill/tree/0343cb4) 用 FFmpeg、语音转写和关键帧生成时间线。本项目移植了 [语音对齐算法](https://github.com/brenoepics/video-to-skill/blob/0343cb4/crates/extractor/src/timeline/align.rs)，见 [MIT 许可](licenses/video-to-skill.txt)。 |
| 借鉴旁白到 Claude Code 技能的流程 | [workflow-to-skill](https://github.com/Nicolas4485/workflow-to-skill/tree/109ee14) 使用本机转写和关键帧。核查版本根目录未见许可证，仅做流程参考。 |
| 留存带讲解的反馈视频 | [FeedbackRecorder](https://github.com/magnuslandahl/FeedbackRecorder/tree/2296fdf) 适合整理视频、关键帧和反馈摘要，生成技能需要另接转换步骤。 |
