# MySkydive 使用指南

打开 MySkydive.app。关闭主窗口后，可用菜单栏降落伞或 **Control + Option + 空格** 重新打开。绿色窗口按钮和 **Control + Command + F** 可切换全屏。窗口变窄时侧栏折叠为图标。

## 第一次使用

1. [构建或安装](../README.md#安装)后，先看「模型」。完整版会自动校验并试运行 Qwen3-VL 4B。轻量版可自行下载，或选「配置在线 API」。点击模型右侧的箭头查看来源。模型名称由服务商决定，在线使用前请核对可用的模型 ID。
2. 在「对话」发送「算一下 128 × 36」。在「记忆与经验」添加工作偏好，选择项目范围、常用、有效期及是否可用于在线问答。点击对话底部的技能菜单或从技能页选择具体方法。
3. 在「环境」点「本机只读检查」，选择磁盘占用，确认执行。等「任务看板」出现完成卡片，打开查看输出。也可在对话底部选择「环境 → 本机 Mac」，输入「检查磁盘占用」并核对目标。
4. 在任务详情点「沉淀技能」，也可以回到对话说「把这部分沉淀成 skills」。检查草稿，确认不含个人资料后保存。点击「在对话中用」，重新指定执行环境。技能仅提供方法，环境权限独立判定。
5. 在「设置 → 权限检查」按需申请辅助功能、屏幕录制、麦克风和语音识别。签名变化后 macOS 可能重新要求授权。更换应用标识后，请在模型及语音设置里重新绑定密钥。

## 环境与凭据

![环境设置](media/myskydive-env.png)

| 目标 | 如何配置 | 执行边界 |
| --- | --- | --- |
| 本机 | 直接运行只读检查 | 使用独立 Ansible 控制端，不需要 SSH |
| Linux | 添加 SSH 环境，填入主机名、端口、用户名。多台用英文逗号分开。先核实主机指纹并加入 known_hosts | 每次最多 20 台，并行上限 4。仅支持磁盘、内存、系统版本、系统时间、身份和运行状态。失败主机可独立重试 |
| 阿里云 | 先[开通极速版和准备模板](https://help.aliyun.com/zh/agent-sandbox/overview-of-templates)，再[创建 API Key](https://help.aliyun.com/zh/agent-sandbox/create-api-key)。按地域核对 API URL 和 Domain | 先验证凭据。运行检查或脚本才会创建计费实例 |
| 火山引擎 | [开通 AgentKit 沙箱](https://docs.volcengine.com/docs/agentkit/quick-start-with-sandbox-templates?lang=zh)，填写[兼容 E2B 的地址、Key 与模板 ID](https://docs.volcengine.com/docs/agentkit/e2b-sdk-cli-integration-practice?lang=zh) | 默认北京地域。请先确认模板提供命令执行能力 |
| 网站 | 在「密钥与账号」添加 HTTPS 登录页。点「打开网站」完成登录，验证码或多因素认证由你操作 | 每个账号使用独立 WebKit 资料。仅绑定来源允许手动填充。可把正文选区带回草稿，发送前检查隐私 |

SSH 密码保存在系统钥匙串。Kerberos 使用系统票据，按 kinit 打开终端进行认证，不保存域密码。目标机需支持相应 SSH 认证和 Ansible 模块，且能找到 Python。首次连接、票据过期或指纹变化时不会跳过认证。停止任务后请核对远端实际状态。

沙箱脚本由用户填写。请求超时为 90 秒，创建实例时申请 180 秒存活时间。应用会在命令返回或抛出异常时请求销毁。若网络中断、未知实例状态或退出应用，请到服务商控制台确认。可复制任务详情中的实例 ID，选择「回收指定实例」重试。服务商可能计费。

## 技能与插件

「技能市场」内置周报、故障总结与磁盘巡检。可导入公开 HTTPS 路径、GitHub 仓库或子目录、单个 SKILL.md，以及只有一份技能说明的 ZIP 或 TGZ 文件。仅读取说明，忽略内附脚本。离线包可另绑更新地址。应用启动及运行期间检查上游，单个来源默认每天一次。受信来源、说明校验通过、权限风险规则未命中且无冲突时可自动启用新版。该规则无法证明外部提示词安全。只信任自己核对过的来源。结构性修改或冲突需手工核对。回退会暂停自动更新。

「插件」可在独立 Web 工作区打开 DSH 市场，也可以从本页安装 npm 包、指定版本、GitHub 地址或本地 TGZ。停止兼容运行时后可卸载或回退最近一次从本页发起的安装或卸载。配置目录与常用 DSH 隔离。第三方插件能运行本地代码，只安装受信来源。启动独立宿主并不意味着每个插件的 UI、命令和模型工具都已接入原生对话。

## 选对入口

| 入口 | 行为 |
| --- | --- |
| 发送 / 普通听写 | 模型回答、调用四则运算或查询最近 12 项同配置任务。需要桌面操作时显示按钮，以用户原话为目标。 |
| 执行桌面 | 用当前模型执行桌面任务，允许键鼠操作。队列空闲时倒计时 3 秒启动。 |
| 语音执行 | 勾选后点声波，说「打开计算器」。提交后关闭选项。收起或离开对话页也会关闭。 |
| 任务看板 | 按状态分列，点击卡片追踪各阶段与重试。每项最多 24 步、15 分钟。只读屏幕只提取结果，仅指引可以标注目标，允许操作才会使用键鼠。 |
| 运行浮窗 | 查看目标、进度和当前步骤，暂停、更正或停止。双按 Esc 可中止桌面操作，已做的动作不会撤销。 |

[任务看板与链路示例](compat.md#任务管理)展示了如何按状态和执行阶段排查问题。任务结果可以在卡片内核对。单凭模型的完成报告会标为待核对。微信仍保留手动处理限制。执行能力受应用控件、权限、模型和可见画面影响。

## 语音和密钥

默认用 macOS 本机普通话识别及系统朗读。点声波开始，停顿约 1.6 秒提交。识别需要麦克风和语音识别，首次使用可能需要在系统设置的键盘听写中下载普通话。点回答边的「朗读」播放，也可以在「语音设置」打开自动朗读。

「语音设置」可分别启用豆包识别和朗读。按需[购买服务](https://console.volcengine.com/speech/new/purchase?ResourceID=volc.speech.mt&projectName=default)，从[控制台管理 API Key](https://console.volcengine.com/speech/new/setting/apikeys?ResourceID=volc.seedicl.default&projectName=default)，在应用内将密钥保存到登录钥匙串。可以更换音色 ID、覆盖密钥或删除密钥。服务可能收费，开通前请核对[官方说明](https://docs.volcengine.com/docs/doubao-voice/console-guidance?lang=zh)。

- [录音文件识别极速版](https://docs.volcengine.com/docs/doubao-voice/recording-file-recognition-lite-http?lang=zh) 使用 volc.bigasr.auc_turbo。点停止后上传本次 WAV，最长 30 秒。录制使用临时文件，停止或取消时删除，取消或超时不上传。
- [语音合成 2.0](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh) 使用 seed-tts-2.0。开启豆包朗读后，会将需要朗读的文字发送给火山引擎，每条最多 500 字。自动朗读也遵循此设置。
- 语音服务与对话模型独立。即使对话使用本机模型，已开启的云语音仍会发送相应数据。未启用时不会调用豆包。

## 数据保存在什么地方

应用首次启动会从同级 OpenSkydive 目录复制对话、记忆、旧任务和模型选择，保留源目录。应用数据位于 ~/Library/Application Support/MySkydive。personal.sqlite 保存最近 60 条对话与显式记录，runs.sqlite 保存任务与事件，skills 保存技能和历史，Compatibility 保存 DSH 独立配置。模型在 ~/Library/Caches/MySkydive。主机和账号别名保存在本机应用偏好，网站会话由 WebKit 管理。密码、模型 API Key 和语音密钥由钥匙串管理。删除账号绑定会删除本机凭据，服务商端的授权须单独撤销。

普通数据库没有额外加密，任务输出可能包含主机名、账号或路径。请勿把敏感信息写入任务、技能、记忆或对话。退出应用后再备份上述目录。需要回退时可重新打开原版应用，两边后续记录不自动合并。

在线问答发送当前问题、相同项目和模型配置下最近 8 条对话节选、允许在线引用的相关记录和手动选择的技能。查询任务也可能发送同配置的任务摘要。在线桌面执行会发送屏幕文字与控件，开启图片选项后还会发送截图。使用云语音的范围见上文。

## 参考项目与实现

- [nanobot 的执行循环](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/loop.py)和[工具加载](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/tools/loader.py)展示了如何让多种入口共用工具。
- [CowAgent 的桌面工具](https://github.com/zhayujie/CowAgent/blob/master/agent/tools/computer/computer_tool.py)将打开应用、读取控件、截图、操作与检查结果串起来。[聊天渠道](https://github.com/zhayujie/CowAgent/blob/master/channel/channel_factory.py)另行接入。
- 还参考了 [OpenClaw](https://github.com/openclaw/openclaw) 的 Mac 交互、[Hermes Agent](https://hermesagent.com/docs/user-guide/features/memory) 的持久记忆和 [DeerFlow](https://github.com/bytedance/deer-flow) 的工具分工。上述框架均非运行依赖。
- 本项目的 [SwiftUI 界面](../native/Personal.swift)、[语音](../native/PersonalVoice.swift)、[模型与记忆](../src/personal.mjs)、[桌面执行](../src/local.mjs)通过本机进程管道协作。模型只能从预设工具中选择，对话工具没有任意命令执行接口。
