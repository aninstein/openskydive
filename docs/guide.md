# OpenSkydive for DeepSeek Harness

在 Mac 上用文字或语音指路、标注、操作应用。插件内含 macOS 原生助手、DSH 工具和技能、DSH 内嵌的 React 任务面板。可以让本机 Qwen3-VL 观察目标屏并逐步操作，也可以让当前 DSH 模型读取控件、执行一批操作并核对结果。

## 安装

需要 macOS 14 或更新版本、已初始化的 DeepSeek Harness。推荐 Apple Silicon。发行包内含 arm64 和 x86_64 通用程序，已在 Apple Silicon 测试。OpenSkydive 0.3.1 已在独立测试配置中验证 Desktop 0.3.0-rc.3、Web 0.3.0-rc.3 和 Web 0.1.1-rc.2 的内嵌入口和模型列表。只在需要本机规划时下载 Ollama 和模型。

在 Desktop 的第三方插件管理器中选择 `dsh-openskydive-1.2.0.tgz`。也可以在安装包所在目录执行下列命令之一。Desktop 用户先用 ⌘Q 完全退出应用。

```sh
# Desktop，使用应用自带的 CLI
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add "$PWD/dsh-openskydive-1.2.0.tgz"

# Web
dsh plugin --profile web add "$PWD/dsh-openskydive-1.2.0.tgz"
```

重启对应的 DSH，在新会话里说「用 OpenSkydive 检查权限和本地模型状态」。如果只拿到了 Git 源码，先按下方开发步骤打包。直接从未构建的 Git 目录安装会缺少原生程序。

## 把任务交给当前 DSH 会话

打开降落伞后默认选择 **DSH 协同**。任务会进入你正在使用的会话，保留聊天输入框里的草稿。发送前检查面板显示的接收模型。回复、文件操作和已有插件的调用都由 DSH 处理，沿用当前会话的权限和额度。

| 选择 | 适合的任务 | 当前对话能看到什么 |
| --- | --- | --- |
| 只用 DSH 工具 | 修改代码、分析项目文件、调用已有技能 | 用户任务和 DSH 自己的工具结果。OpenSkydive 不启动视觉模型。 |
| 本机只读提取 | 从窗口读到数字后交给 DSH 整理 | 本机模型提取的文字和状态，不传原图。只观察，不执行键鼠动作。 |
| 本机允许操作 | 切换应用、点选控件、核对回执 | 动作类型、步数和状态。填了回执则返回匹配情况，未填时可返回模型提取的文字。 |

**例子**　选「本机只读提取」，任务写「将这些数据整理成 Markdown 表格，核对合计」，本机子任务写「只提取当前窗口中可见的商品名、数量和单价」。点「交给 DSH」，等小窗出现后在倒计时内切到目标窗口。读到的数据可能有误，请核对原文。只需 DSH 读项目文件时，直接选「只用 DSH 工具」。

本机子任务留空时使用原始任务。DSH 决定是否调用 `openskydive` 的 `assist`。只有发起任务的会话和当前轮次可以使用这份单次授权，须在 5 分钟内调用。看屏操作与本机队列共用桌面，最多执行 24 步。未调用工具、队列暂停或桌面被占用时，不能据此判断任务完成。停止 DSH 的主任务请用对话停止按钮。浮窗里的红色方块只中断当前桌面操作。

**纯本地** 和 **在线 API** 由所选模型独立规划。普通视觉任务中，提取结果只在发起请求的面板和会话临时可见，最长保留 30 分钟。点「预览并交给 DSH」可删改后手动发送。协同回传和手动发送的内容会进入 DSH 对话记录。独立在线 API 模式仍按其配置向服务商传输数据。

**微信** 和其他应用一样支持桌面任务。选择「纯本地」和「允许操作」，输入「帮我打开一下那个微信」即可直接唤起，确认微信到达前台后才标记完成。包含后续步骤或预期回执的任务按普通视觉流程处理。使用在线模型时，可见的聊天内容也可能随画面或文字发送给服务商。

面板还提供可选的本机工具，可单次打开微信、预览窗口文字或填写当前空白输入框。后两项需在 5 秒内手动切到微信。填写草稿前请核对收件人并点选空白聊天输入框。

## 看屏执行与运行小窗

以下说明适用于本机和独立在线模型的视觉任务。输入或说出目标后，模型从当前画面选择一个动作。每次操作后，插件重新读取屏幕，把已执行的动作、应用变化和新增文字交给模型。找不到目标或尝试重复输入时会重新观察，仍无法判断就停止。每次最多执行 24 步，限时 15 分钟。

<img src="media/running-task.png" width="392" alt="运行小窗实测截图，显示任务、模型、上一步动作及进度">

运行小窗会随任务出现，显示任务目标、执行阶段和步数。规划下一步时会保留上一步操作和已识别的目标名称。可拖动、暂停纠正或停止。可在设置中调节速度。面板里的任务记录会列出已执行的动作类型。模型的简短反馈会在小窗显示。要验证结果，可填写操作后才会出现的「预期回执」。退出或锁屏后中断的任务不会自动重放。

- **普通任务**　例如打开应用或在当前页面查找信息，都由模型根据新画面逐步规划。应用名来自本机安装信息。结果受模型能力、权限、目标窗口和步数限制。
- **快捷工具**　单独选择「飞书 · 新建空白文档」或「行情 · 创业板指」才调用固定功能。前者使用本机已登录的 `lark-cli` 用户账号，后者打开东方财富并查询腾讯行情。直接输入同样的话按所选模式处理。
- **手动操作**　涉及登录、授权、发送、付款、删除等敏感步骤请亲自处理。请全程看护，点红色方块停止。

### 验证模型有没有看图

运行 `npm run test:vision`。练习窗口每轮随机生成一个英文目标和三个乱序按钮。目标只出现在图片里，模型根据截图选择同名单词，真实的 AppKit 按钮处理点击。三轮都正确且出现新回执才通过。这个测试在离屏视图中进行，不操作个人桌面。

**亲自试一次**　在仓库运行 `npm run practice` 打开本机练习窗口。回到 DSH 的降落伞面板，先选「纯本地」，输入「逐轮看屏幕，点击与 Select 后面英文单词同名的按钮，完成三轮」，预期回执填 `Round complete`。选择「允许操作」，点击「直接执行」，在倒计时内切回练习窗口。这里会移动真实鼠标。练习窗口只负责出题和核对按钮，不产生点击。关闭窗口后再次运行可重新出题。

[查看跨应用实测回放](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4)　这次通过 DSH Web 面板提交任务，使用本机 Qwen3-VL 4B。模型从另一个测试窗口切到已启动的 LiveWord 测试应用，完成三轮后匹配到回执。视频把练习窗口和进度小窗的定时截图并排展示，已裁去无关区域。

## 第一次授权

点降落伞 → **权限检查**。检查只读取权限状态，不会录音、截屏或移动鼠标。

- **只标位置**　选「仅指引」。辅助功能可以读取控件，屏幕录制可以识别图像和文字，按需授权。
- **代点或打字**　选「允许操作」。如果 DSH 拦截，点「打开 DSH 设置」，向下找「偏好设置」里的「允许请求使用系统鼠标和键盘」。没有跳转按钮时，从 DSH 左栏「插件 → 自动电脑操作」进入。回到原会话点降落伞，检查 Mac 的「辅助功能」。
- **说话下任务**　只在使用语音时需要麦克风和语音识别。只打字可以跳过这两项。

![在 DSH 偏好设置中找到键鼠开关](media/permissions.gif)

点缺少权限那行的「请求授权」。如果系统没有再次询问，点「打开设置」，在「系统设置 → 隐私与安全性」里选对应项目，允许系统提示的应用。屏幕录制在部分系统上叫「屏幕与系统音频录制」。桌面版和启动 Web 服务的程序可能需要分别授权。按提示重启对应应用，再点「重新检查」。如果显示「继续队列」，确认队列内容后再点它。

## 先试一句话

1. 在 DSH 会话输入栏点 **降落伞**，或直接输入 `/sky` 并回车。面板直接显示在当前 DSH 窗口中。按 Esc 或点 × 关闭，聊天草稿保留。
2. 选 **纯本地** 和 **仅指引**，点 **语音**，允许麦克风和语音识别，说 **「标出保存按钮」**。普通话转写会实时显示，停顿约 1.6 秒后提交。再点一次取消。若已有草稿或回执，语音会补进草稿，核对后点 **直接执行**。
3. 提交前核对数据去向，提交后在 3 秒内切到目标窗口。若只需标注，请选 **仅指引**。点红色方块可以停止。

也可以说「打开任务管理」「暂停队列」「继续队列」「停止当前任务」。暂停队列只阻止下一项启动。要进入或退出语音输入，点面板里的声波按钮。单条上限 30 秒，音频不落盘。若普通话识别不可用，请检查 macOS 听写语言和隐私权限。

## 选择模型

- **本机**　在「本机模型」中切换 Qwen3-VL 2B、4B、8B。✓ 表示已下载。权重分别约 1.9、3.3、6.2 GB，首次另需 Ollama 运行程序。选择会保留到下次启动。命令行可用 `npm run setup:local -- qwen3-vl:2b-instruct` 和 `npm run local -- --model qwen3-vl:2b-instruct 标出保存按钮`。
- **在线**　点 **配置在线 API**，选服务商，确认模型 ID，填入 API Key。可点 **测试连接** 发送一条测试文本，可能计费。点 **保存并使用** 后，新任务才走在线接口。无需下载本地模型。点 **纯本地** 即可退出在线模式。
- **数据范围**　在线模式默认仅发送任务、可见文字、控件、应用信息和操作记录。支持图片的模型可单独开启整屏截图。请在提交前隐藏敏感信息。保存时密钥经本机 DSH 插件传给 Mac 钥匙串，任务记录不含密钥。重新打开会话默认使用 DSH 协同。切换服务不会改派已入队任务，原配置变化时请新建任务。

| 服务商 | 预设 Base URL | 模型 ID 示例 |
| --- | --- | --- |
| [DeepSeek](https://api-docs.deepseek.com/) | `https://api.deepseek.com` | `deepseek-flash` |
| [智谱 GLM](https://docs.bigmodel.cn/cn/guide/start/quick-start) | `https://open.bigmodel.cn/api/paas/v4` | `glm-5.4` |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/openai) | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-4-hydrogen` |
| [xAI Grok](https://docs.x.ai/developers/quickstart) | `https://api.x.ai/v1` | `grok-4.7` |
| [OpenAI](https://developers.openai.com/api/docs/models/gpt-4.1-mini) | `https://api.openai.com/v1` | `gpt-4.1-mini` |

按账号实际可用模型填写。**自定义兼容接口** 支持 HTTPS、Bearer 密钥和 OpenAI Chat Completions 消息格式，自动补全 `/chat/completions`。只填你信任的地址，修改地址需要重新输入密钥。测试连接只验证文字回复，视觉与桌面动作需要单独测试。在线模式由任务面板选择，DSH 的 `local` 始终在本机运行。

### 通过 DSH 工具调用

1. 如 `localReady` 为 false，告诉 DSH「调用 openskydive 的 prepare，允许下载约 3.5 GB 的本地模型和运行程序」。下载超时可重试，或在仓库目录执行 `npm run setup:local`。已准备好则跳过。
2. 说「用 OpenSkydive 本地指引模式，标出当前窗口的关闭按钮，不要点击」。把目标窗口放在目标屏前台，隐藏敏感内容，在浮窗点播放图标。首次使用按 macOS 提示为实际启动程序授权屏幕录制、辅助功能，需要时退出并重开对应宿主。不同宿主的权限可能不同。
3. 试用控制模式，例如「用 OpenSkydive 本地控制打开计算器，输入 37 + 5 并核对答案」。CLI 和 MCP 普通任务直接开始，连续执行。敏感操作可能需要接管。可以拖动控制条、调整速度，或暂停后输入新要求并回车。点红色方块结束任务，停止不会撤销已完成的输入。
4. 要把具体任务留在本机，可以说「用 openskydive 的 local 打开本机指引面板，不传 goal，我在面板输入」。在面板文本框输入或使用 macOS 听写，切到目标窗口后开始。需要操作时明确指定 control。

## 运行方式和数据范围

| 方式 | 观察和规划 | DSH 获得的内容 |
| --- | --- | --- |
| `local` | 插件按需启动私有 Ollama 进程，在随机的 127.0.0.1 端口运行所选视觉模型，默认 `qwen3-vl:4b-instruct`，可在 `status`、`local` 和 `prepare` 指定 `model`。每次读取新画面后生成一个结构化动作，默认最多 8 步，可选 1–12 步。结束时关闭服务。 | 工具仅返回固定状态、完成步数、模型名。你在 DSH 输入的任务、工具参数仍由 DSH 处理。本地失败不会自动切换到远端规划。 |
| `start`、`act`、`observe`、`watch`、`flow` | 当前 DSH 模型使用辅助功能和中英文 OCR。流式规划 `flow` 会额外调用当前模型，按完整 JSON 行逐批处理。 | 屏幕文字、控件和面板纠正内容进入 DSH 会话，可能发送给模型并留在日志。仅当 start 选择 image 且模型支持时才附加目标屏截图，截图由 DSH 附件服务保存。 |
| 面板语音 | 通过本机 Apple Speech 转写普通话，点声波按钮开始，再点可取消。 | 临时转写经 DSH 插件回到发起收音的面板，语音任务按所选模型执行。音频不保存。DSH 自带的听写按钮独立运行。 |

插件按需截取**整个主显示器**，其他应用也可能可见。可读取前台控件以及与目标有关的程序坞、应用列表和窗口位置，部分应用不提供辅助功能信息。密码框检测依赖系统标记，无法保证屏幕敏感内容被遮挡。避免在未受信任的远程 DSH 会话中启用。付款、发送、删除、授权和敏感输入请自行接管。助手会移动真实鼠标，无法后台隔离操作。降落伞面板的普通视觉任务默认连续执行，请全程看护。

本地模型与 Ollama 存在 `~/Library/Caches/dsh-openskydive`，若机器已安装同版 Spacedive 运行时，则复用 `~/Library/Caches/dsh-spacedive`，请勿在其他插件仍需要该目录时删除它。初次准备占用约 3.7 GiB。程序包按 SHA-256 校验，模型由 Ollama 拉取和校验。无需另装 Freefall、Ollama App 或常驻服务。卸载插件后缓存保留，可在退出助手后通过 Finder 移除该目录。

## 工具接口

`openskydive` 的 `op` 支持以下调用。默认 `mode: "guide"` 只允许标注和等待，实际操作需在开始时指定 `control`。以下分行示例里的 frame 须替换为上次返回的值。

```jsonl
{"op":"status"}
{"op":"local","mode":"guide","goal":"圈出保存按钮"}
{"op":"start","mode":"control","goal":"在测试表单中填写标题，不提交"}
{"op":"act","frame":"上次返回的 frame","actions":[{"kind":"click","target":"标题"},{"kind":"type","text":"样例"}]}
{"op":"watch","until":"样例"}
{"op":"stop"}
```

- `act` 每批 1–8 步，坐标以返回画面左上角为原点。支持 click、doubleClick、rightClick、move、drag、scroll、type、key、open、mark、wait。可用唯一的 `target` 名称代替 x、y。拖动终点用 toX、toY，滚动 dy 向下为正。open 的 text 为应用 Bundle ID，key 使用小写美式键名和可选 modifiers 数组（cmd、ctrl、alt、shift）。
- `flow` 需要已开始的 DSH 会话及最新 frame，复用原任务，通过当前 DSH 模型流式执行最多 16 个动作。只接受有明确文字标签的指针目标。遇到歧义、跨应用、重复计划或用户干预时停下核对。可通过 `until` 指定预期回执。
- `observe` 刷新画面，`ocr:false` 可以跳过 OCR。`watch` 按文字片段匹配，默认等待约 10 秒。每帧仅供一次操作，超过 90 秒、窗口或应用切换后需重新观察。空闲 180 秒后原生助手退出。
- `completed` 表示已派发的步数，`matched` 表示观察到了指定文字。两者都不能证明业务已经完成。中断后请先检查现场，避免重复提交。`model-reports-done` 仅为模型判断。

## 开发与验证

源码构建需要 Node.js 22.19+、macOS 和 Xcode Command Line Tools。执行时遵守所用 DSH 版本的 Node 要求。

```sh
npm ci
npm run build
npm run doctor
npm test
npm run setup:local
npm run test:model
npm run pack:compat
```

也可在仓库直接运行 `npm run local` 打开指引面板，或运行 `npm run local -- --control` 打开控制面板。此入口直接调用本机程序，不经过 DSH。

测试覆盖工具注册、权限和会话隔离、流式分批、取消、降落伞入口和语音取消、本机面板状态、OCR 与坐标转换。真模型测试脚本使用合成控件和合成画面，检查控件定位、应用启动计划和纯图片定位，不对用户应用派发输入。前身 Spacedive 已用 0.1.1-rc.2、桌面内置 0.2.1-rc.5、0.3.0-rc.3 的 CLI 在隔离 Web profile 安装并读取工具状态。已用构造的请求和回复验证在线协议。未验证付费 API 实际调用、真实麦克风、任意应用的完整键鼠任务和速度对比。当前实现不提供连续语音边说边做、独立系统光标或多屏控制。

## 来源

- [nafisfaysal/OpenSkydive](https://github.com/nafisfaysal/OpenSkydive) 提供了原生桌面交互方面的参考。[源码对比](comparison.md) 记录具体差异和验证范围。

- [OpenAI Skydive](https://openai.com/index/meet-skydive/) 提供交互参考。本项目独立实现，不包含 OpenAI 模型和服务。
- [dsh-skydive](https://github.com/howtomakeaname/dsh-skydive) 提供批处理与流式操作的设计参考。本仓库没有复制其受非商业限制的源码。
- [Freefall 本地模型选择](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/first_model.py) 提供模型选型参考。已嵌入 [Freefall 本机语音识别源码](../native/Freefall/OnDeviceSpeech.swift)，保留 [MIT 许可](../native/Freefall/LICENSE)。运行时使用 [Ollama](https://github.com/ollama/ollama/releases/tag/v0.40.23) 与 [Qwen3-VL](https://ollama.com/library/qwen3-vl:4b-instruct)，它们适用各自的许可。
- [ysyyhhh/dsh-pet](https://github.com/ysyyhhh/dsh-pet/tree/a17346b9c41efb4220f387216008928bba652e0e/src/core) 的状态机、优先级、事件分类及类型定义直接嵌入 [src/pet](../src/pet)。入口为自绘降落伞图标，保留 [MIT 许可](../src/pet/LICENSE)。

## 桌面助手和任务记录

点降落伞或输入 `/sky` 打开 DSH 内嵌面板。`op=assistant` 会通知对应会话打开面板。页面和插件通过 DSH 的同源接口交换任务和进度，插件不会额外监听端口。使用本机 Web 时请选择 localhost 或 127.0.0.1。所有桌面动作、收音和授权都发生在运行插件的 Mac 上。只在你信任的本机 DSH 中使用。

看板按待执行、执行中、待处理、已完成分列。点卡片查看阶段、耗时和重试记录。新任务先进先出，每次最多执行 24 步、15 分钟。时间从出队开始计算，包括等待授权和模型加载。单独使用工具的 `local` 和 `flow` 遵循各自的步数限制。

任务文字、模式、回执条件、进度、状态以及快捷操作返回的文档链接和行情保存在 `$DSH_HOME/openskydive/` 中的 `desktop-tasks.json` 或 `web-tasks.json`，默认 DSH_HOME 为 `~/.dsh`。手动运行 `npm run assistant` 的共享界面仍使用 `~/Library/Application Support/dsh-openskydive/tasks.json`。文件为明文，权限为 0600。任务记录不保存截图、OCR 结果或模型原始输出。不要在任务中写入机密。要清除一条历史，在管理页点击对应行的垃圾桶。

使用 `openskydive float` 可显示共享浮窗，任务页或菜单栏可随时打开。拖动浮窗调整位置。点右侧斜箭头展开详情，点降落伞收成球，从竖三点菜单返回主窗口。可在菜单栏关闭浮窗或退出应用。若有未完成的任务，重新打开后先检查现场，再手动重试。队列暂停只影响后续任务。运行中的任务可以在原生控制条暂停和修改指令。重试会创建一条新任务，已经执行的步骤可能被再次执行。

## 安装排查

- 找不到工具时，核对 Desktop 和 Web 的安装目标，在插件页确认 `dsh-openskydive` 已启用，并开启新对话。
- 遇到 `ERR_PNPM_UNEXPECTED_STORE` 时，使用与现有配置相同主版本的 pnpm 和 DSH CLI。无需清空已有插件或全局切换存储目录。
- `npm run doctor` 反映当前启动环境的权限。终端和 Desktop 的权限可能不同。
- 模型准备期间请保持网络连接，等下载和校验结束再创建任务。使用 Apple Silicon 测试过本机推理，Intel 运行时兼容性未经验证。

## 录制

`npm run record` 在独立测试构建中启动真实队列和本机模型，通过 macOS ScreenCaptureKit 分别录制任务管理页、浮窗和 Orbit Lab。三路视频位于命令打印的本地目录中。录制只选择当前示例进程自己的窗口，关闭系统声音和麦克风。演示中预设任务内容和验收条件，模型根据每次观察决定点击哪一个控件。示例不会向其他应用注入键鼠事件。
