# OpenSkydive Personal · Mac 个人助理

从菜单栏的纸飞机或 **Control + Option + 空格** 打开。给助理一个目标，选择对话、只读屏幕或允许操作。原有的 DSH 面板可以单独安装，两者各有自己的任务和记录。

![本机 4B 模型在独立版中回答计算问题](media/personal.png)

## 第一次使用

1. 在 Apple Silicon Mac 上准备 macOS 14+、Xcode Command Line Tools 和带 LICENSE 文件的官方 arm64 Node.js 24 发行包。在仓库根目录运行下面的命令。构建产物已带 Node.js，运行时无需安装 DSH 或启动终端。
2. 打开左下角的模型列表，选择已有的本机模型或下载一个。也可以点「配置在线 API」填入服务商的模型 ID 和密钥。重启后默认使用本机模型。
3. 先发送「帮我算一下 128 × 36」。点「我的记忆」添加一条偏好，再提问测试。可以单独删除记忆，也可以只清空对话。
4. 打开「权限检查」，按需申请权限。若之前拒绝过，点「系统设置」手动启用 OpenSkydive，再退出重开。编译后签名发生变化时，macOS 可能要求重新授权。

~~~sh
npm run build:personal
open bin/Personal/OpenSkydive.app
~~~

构建也会输出 bin/OpenSkydive-mac-arm64.zip。此版本仅本机临时签名，未经 Apple 公证。把应用放在固定位置再授权。

## 选对入口

| 入口 | 行为 |
| --- | --- |
| 发送 / 普通听写 | 模型回答、调用四则运算或查询最近 12 项同配置任务。需要桌面操作时显示按钮，以用户原话为目标。 |
| 直接执行桌面任务 | 用当前模型执行桌面任务，允许键鼠操作。队列空闲时倒计时 3 秒启动。 |
| 本次语音直接执行 | 勾选后点声波，说「打开计算器」。提交后关闭选项。收起或离开对话页也会关闭。 |
| 任务看板 | 按状态分列，点击卡片追踪各阶段与重试。每项最多 24 步、15 分钟。只读屏幕只提取结果，仅指引可以标注目标，允许操作才会使用键鼠。 |
| 运行浮窗 | 查看目标、进度和当前步骤，暂停、更正或停止。双按 Esc 可中止桌面操作，已做的动作不会撤销。 |

[任务看板与链路示例](../README.md#任务管理)展示了如何按状态和执行阶段排查问题。任务结果可以在卡片内核对。单凭模型的完成报告会标为待核对。微信仍保留手动处理限制。执行能力受应用控件、权限、模型和可见画面影响。独立版暂未集成通用消息渠道、技能市场或多智能体调度。

## 语音和密钥

默认用 macOS 本机普通话识别及系统朗读。点声波开始，停顿约 1.6 秒提交。识别需要麦克风和语音识别，首次使用可能需要在系统设置的键盘听写中下载普通话。点回答边的「朗读」播放，也可以在「语音设置」打开自动朗读。

「语音设置」可分别启用豆包识别和朗读。按需[购买服务](https://console.volcengine.com/speech/new/purchase?ResourceID=volc.speech.mt&projectName=default)，从[控制台管理 API Key](https://console.volcengine.com/speech/new/setting/apikeys?ResourceID=volc.seedicl.default&projectName=default)，在应用内将密钥保存到登录钥匙串。可以更换音色 ID、覆盖密钥或删除密钥。服务可能收费，开通前请核对[官方说明](https://docs.volcengine.com/docs/doubao-voice/console-guidance?lang=zh)。

- [录音文件识别极速版](https://docs.volcengine.com/docs/doubao-voice/recording-file-recognition-lite-http?lang=zh) 使用 volc.bigasr.auc_turbo。点停止后上传本次 WAV，最长 30 秒。录制使用临时文件，停止或取消时删除，取消或超时不上传。
- [语音合成 2.0](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh) 使用 seed-tts-2.0。开启豆包朗读后，会将需要朗读的文字发送给火山引擎，每条最多 500 字。自动朗读也遵循此设置。
- 语音服务与对话模型独立。即使对话使用本机模型，已开启的云语音仍会发送相应数据。未启用时不会调用豆包。

## 数据保存在什么地方

对话和主动添加的记忆位于 ~/Library/Application Support/OpenSkydive/personal.sqlite，队列位于同目录的 tasks.json。两者都是本机文件，未做额外加密。对话保留最近 60 条，推理时使用同一模型配置范围内最近 8 条的节选。本机模型共用一组历史，在线配置按指纹分开。记忆最多 20 条，每条上限 240 个 UTF-16 码元，所有模型共享。请勿记录密码和密钥。

在线问答会发送当前问题、记忆和近期对话，查询任务时还会发送相应的任务摘要。在线桌面操作会发送屏幕文字、控件和操作记录，允许图片后还会发送整屏截图。密钥由原生程序保存在钥匙串。独立版和 DSH 插件复用模型缓存以及桌面互斥锁，独立版不会把对话和任务自动交给 DSH。

## 参考项目与实现

- [nanobot 的执行循环](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/loop.py)和[工具加载](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/tools/loader.py)展示了如何让多种入口共用工具。
- [CowAgent 的桌面工具](https://github.com/zhayujie/CowAgent/blob/master/agent/tools/computer/computer_tool.py)将打开应用、读取控件、截图、操作与检查结果串起来。[聊天渠道](https://github.com/zhayujie/CowAgent/blob/master/channel/channel_factory.py)另行接入。
- 还参考了 [OpenClaw](https://github.com/openclaw/openclaw) 的 Mac 交互、[Hermes Agent](https://hermesagent.com/docs/user-guide/features/memory) 的持久记忆和 [DeerFlow](https://github.com/bytedance/deer-flow) 的工具分工。上述框架均非运行依赖。
- 本项目的 [SwiftUI 界面](../native/Personal.swift)、[语音](../native/PersonalVoice.swift)、[模型与记忆](../src/personal.mjs)、[桌面执行](../src/local.mjs)通过本机进程管道协作。模型只能从预设工具中选择，对话工具没有任意命令执行接口。
