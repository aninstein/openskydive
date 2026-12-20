# OpenSkydive 个人助理使用指南

个人版已停止单独发布。打开 OpenSkydive Desktop.app，在 CLI 和 MCP 共用的主窗口进入「对话」。按 **Control + Command + F** 进入或退出全屏。

关闭主窗口会保留悬浮窗。用菜单栏降落伞或 `openskydive settings` 返回。**Control + Option + 空格** 默认切换悬浮窗，可以在「设置」修改。点「设置 → 结束助理」只结束会话进程。点菜单栏「退出 OpenSkydive」退出共享界面。

## 第一次使用

1. [安装 Desktop](https://github.com/aninstein/openskydive-desktop) 后打开「本机模型」，按需选择对话模型和视觉模型。也可以选择「配置在线 API」。
2. 在「对话」发送「算一下 128 × 36」。在「记忆与经验」添加工作偏好，选择项目范围、常用、有效期及是否可用于在线问答。点击对话底部的「＋ → 技能」菜单或从技能页选择具体方法。
3. 在「环境」点「本机只读检查」，选择磁盘占用，确认执行。等「任务看板」出现完成卡片，打开查看输出。也可在对话底部选择「＋ → 环境 → 本机 Mac」，输入「检查磁盘占用」并核对目标。
4. 在任务详情点「沉淀技能」，也可以回到对话说「把这部分沉淀成 skills」。检查草稿，确认不含个人资料后保存。点击「在对话中用」，重新指定执行环境。技能仅提供方法，环境权限独立判定。
5. 在「设置 → 权限检查」按需申请辅助功能、屏幕录制、麦克风和语音识别。签名变化后 macOS 可能重新要求授权。更换应用标识后，请在模型及语音设置里重新绑定密钥。

## 环境与凭据

![环境设置](media/openskydive-env.png)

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
| 对话 | 直接输入，按回车发送。可随时补充信息，未完成的模型回复会被新问题取代。右键消息可复制、朗读、沉淀技能或保存经验。 |
| 麦克风 | 点一次开始本机连续听写。临时字幕不会改写输入框里的文字。每个定稿句子作为聊天消息提交，执行任务时仍可说话。点挂断或说「结束通话」停止。 |
| 桌面操作 | 在聊天框提出明确的桌面要求，自动交给本机执行器。普通操作不再逐条询问是否调用工具。说「停一下」可中止对话发起的任务，明确说「不对，改成…」可以更换目标。 |
| 实时协作 | 点「＋ → 实时协作 · 持续看屏」开启持续桌面观察，适用于需要结合画面边说边操作的场景。与普通语音对话共用麦克风，二者单独启动。 |
| 任务看板 | 按状态分列，点击卡片追踪各阶段与重试。个人助理交互任务最多 96 步、45 分钟，兼容版的普通长任务仍是 24 步、15 分钟。 |
| 运行浮窗 | 待运行时显示麦克风和运行，可从「更多」进入「调节」。启动后运行键变成暂停键，右边新增红色方块用于停止任务。点暂停后可继续原任务。跳动的红色圆点只控制收音。 |

在主窗口的「设置」中可以调整「屏幕边缘跑马灯」。开启后，思考或执行任务时每块屏幕的边缘都会显示流光。暂停、等待输入、结束任务或仅保持语音监听时，灯效淡出。开启 macOS「减少动态效果」后改用静态边光。

本机桌面任务支持实时取景。移动鼠标、点击、滚动或打字不会自动暂停。助手和你共用鼠标与键盘焦点，可能移动指针。想独占桌面时点暂停，点播放继续。可在输入栏直接补充指令。点右侧斜箭头展开详情，点降落伞收成球，从竖三点菜单返回对话。见[窗口形态与交互说明](window-states.md)。常用应用的纯启动指令会跳过倒计时和模型。见[实时桌面执行与练习](realtime.md)。

[任务看板与链路示例](compat.md#任务管理)展示了如何按状态和执行阶段排查问题。任务结果可以在卡片内核对。单凭模型的完成报告会标为待核对。选择「允许操作」后，输入「帮我打开一下那个微信」可直接唤起微信，应用会核对前台进程。涉及后续步骤或预期回执时，按普通桌面任务处理。使用在线模型时，请注意聊天内容可能随屏幕文字或截图发给服务商。执行能力受应用控件、权限、模型和可见画面影响。

连续语音把最终识别的句子保存为本机聊天记录。环境中的其他人说话也可能触发操作。切到其他页面或收起主窗口时，浮窗会保留通话状态。请在离开电脑前挂断。明确的网页访问或搜索会向目标网站或搜索服务提交地址或关键词。没有指定搜索服务时使用 Bing。

## 屏幕标注

在聊天框或实时协作里直接说出目标，也可以在「＋ → 屏幕标注」选择工具，再补充控件名称。工具菜单只填写指令，发送后才执行。标注只会在当前画面上短暂显示，鼠标仍可操作原页面。

| 工具 | 示例 |
| --- | --- |
| 文字说明 | 用文字标注「搜索框」为「输入要查询的内容」 |
| 虚拟指针 | 用指针指向「帮助」 |
| 箭头指引 | 用箭头指向「搜索框」 |
| 圈选目标 | 圈出「下一步」按钮 |

可以一次说「先用箭头指向搜索框，然后圈出搜索按钮」。每一步都根据当前画面定位，找不到唯一匹配时会交给视觉模型判断。单独的标注指令不会点击或输入。想看实际操作，可以说「用浏览器打开谷歌首页，搜索 SwiftUI，然后打开第一条搜索结果，边操作边讲解」。也可以在执行中说「停一下」打断。

## 语音和密钥

「实时协作」使用本机普通话识别和已安装的视觉模型，独立于下面的单次听写和云语音设置。在浮窗中勾选「语音反馈」可分段朗读看屏问答。详见[启动、打断与隐私](realtime.md#实时协作)。

在「＋」菜单可以选择单次听写。默认使用 macOS 本机普通话识别，停顿约 1.6 秒提交。识别需要麦克风和语音识别，首次使用可能需要在系统设置的键盘听写中下载普通话。右键回答选择「朗读」播放，也可以在「语音设置」打开自动朗读。

「语音设置」可分别启用豆包识别和朗读。按需[购买服务](https://console.volcengine.com/speech/new/purchase?ResourceID=volc.speech.mt&projectName=default)，从[控制台管理 API Key](https://console.volcengine.com/speech/new/setting/apikeys?ResourceID=volc.seedicl.default&projectName=default)，通过共享语音设置保存到当前用户的本机配置。可以更换音色 ID、覆盖密钥或删除密钥。服务可能收费，开通前请核对[官方说明](https://docs.volcengine.com/docs/doubao-voice/console-guidance?lang=zh)。

- [录音文件识别极速版](https://docs.volcengine.com/docs/doubao-voice/recording-file-recognition-lite-http?lang=zh) 使用 volc.bigasr.auc_turbo。点停止后上传本次 WAV，最长 30 秒。录制使用临时文件，停止或取消时删除，取消或超时不上传。
- [语音合成 2.0](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh) 使用 seed-tts-2.0。开启豆包朗读后，会将需要朗读的文字发送给火山引擎，每条最多 500 字。自动朗读也遵循此设置。
- 语音服务与对话模型独立。即使对话使用本机模型，已开启的云语音仍会发送相应数据。未启用时不会调用豆包。

## 数据保存在什么地方

个人助理数据位于 `~/Library/Application Support/OpenSkydive/Desktop/`。`personal.sqlite` 保存会话与记忆，`runs.sqlite` 保存任务与事件，`skills` 保存技能和历史，`Compatibility` 保存 DSH 配置。共享缓存优先复用兼容的 `~/Library/Caches/dsh-spacedive`，否则使用 `~/Library/Caches/dsh-openskydive`。

如果 Desktop 目录尚不存在，第一次打开助理会从旧 Personal、MySkydive 或早期 OpenSkydive 目录按顺序选择一份历史复制。原目录保留。已有 Desktop 数据时保持两份历史独立。进入「设置 → 本机数据 → 在 Finder 中查看 → 旧版数据」可定位原 Personal 目录。

主机和账号别名保存在本机应用偏好中。升级会导入旧版账号列表，密码、模型 API Key 和语音密钥保留在旧版钥匙串条目里，请在新版重新绑定，网站也需重新登录。删除账号绑定只会删除当前应用的本机凭据，服务商端的授权须单独撤销。系统可能要求重新授权辅助功能、屏幕录制、麦克风和语音识别。

普通数据库没有额外加密，任务输出可能包含主机名、账号或路径。请勿把敏感信息写入任务、技能、记忆或对话。退出应用后再备份上述目录。需要回退时可重新打开原版应用，两边后续记录不自动合并。

在线问答发送当前问题、相同项目和模型配置下最近 8 条对话节选、允许在线引用的相关记录和手动选择的技能。查询任务也可能发送同配置的任务摘要。在线桌面执行会发送屏幕文字与控件，开启图片选项后还会发送截图。使用云语音的范围见上文。

## 参考项目与实现

- [nanobot 的执行循环](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/loop.py)和[工具加载](https://github.com/HKUDS/nanobot/blob/main/nanobot/agent/tools/loader.py)展示了如何让多种入口共用工具。
- [CowAgent 的桌面工具](https://github.com/zhayujie/CowAgent/blob/master/agent/tools/computer/computer_tool.py)将打开应用、读取控件、截图、操作与检查结果串起来。[聊天渠道](https://github.com/zhayujie/CowAgent/blob/master/channel/channel_factory.py)另行接入。
- 还参考了 [OpenClaw](https://github.com/openclaw/openclaw) 的 Mac 交互、[Hermes Agent](https://hermesagent.com/docs/user-guide/features/memory) 的持久记忆和 [DeerFlow](https://github.com/bytedance/deer-flow) 的工具分工。上述框架均非运行依赖。
- 本项目的 [SwiftUI 界面](https://github.com/aninstein/openskydive-desktop/blob/main/native/Personal.swift)、[语音](../native/SpeechOutput.swift)、[模型与记忆](https://github.com/aninstein/openskydive-desktop/blob/main/agent/personal.mjs)、[桌面执行](../src/local.mjs)通过本机进程管道协作。模型只能从预设工具中选择，对话工具没有任意命令执行接口。
