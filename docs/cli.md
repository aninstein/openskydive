# 把 Mac 操作接入现有 Agent

[English](cli.en.md)

CLI 和 MCP 共用原生执行器与本地模型。宿主 Agent 负责理解对话、选择业务技能和设计策略。

[长任务、定时与事件唤醒（本地源码）](tasks.md)

[屏幕画板与动画](screen-ink.md) · 使用 `openskydive config board` 配置透明度，`openskydive board explain "在屏幕上讲解最长递增子序列"` 开始讲解，`openskydive board save` 保存整屏 PNG。MCP 工具为 `openskydive_board`。

## 安装与窗口

适用于 Apple Silicon Mac 和 macOS 14 及以上版本。原生执行器和音频助手已预编译，无需拉取源码或安装 Xcode。 [按宿主查看安装命令](plugins.md)

Homebrew 自带 Node.js 运行环境。

```sh
brew install aninstein/tap/openskydive
```

也可以用 npm 直接安装 GitHub 发行包，需要 Node.js 22.19+。

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.4.0/openskydive-1.4.0.tgz
```

如需本地模型，运行以下命令。

```sh
openskydive install
openskydive config
```

`install` 单独执行只准备 Qwen3-VL 4B 及运行时。已有相应模型时复用。也可以直接执行下面的项目安装，它会做同样的准备。仅安装 npm 包不会在后台下载数 GB 的模型。图形界面可以单独安装、停止、校验模型、切换本机视觉模型和检查权限。

`openskydive config` 打开「模型管理」，可搜索、安装、校验、切换模型或配置在线 API。切换仅影响新任务。`openskydive settings` 打开「设置」，可更改悬浮球快捷键、语音来源和跑马灯，检查系统权限、查看本机数据。`openskydive float` 单独显示[悬浮窗](window-states.md)，可输入指令、听写或接管任务。第一个进程随窗口常驻，后续调用聚焦同一实例。需要完全退出时，使用 macOS 菜单栏降落伞中的「退出 OpenSkydive」。运行时的任务浮窗、指针、暂停和接管仍由本机执行器提供。

在「当前分工」里，宿主负责对话和目标理解。「桌面视觉」可选本机模型或在线 API。本机多模态模型也能处理文字，不要求额外安装纯文本模型。在线视觉默认按所选配置发送屏幕文字、控件和操作记录，打开图片选项后还会发送截图。已保存的文本配置不会改变宿主模型。

CLI 的 `openskydive vision '{"mode":"guide","goal":"标出搜索框"}'` 和 MCP 的 `op=vision` 跟随「桌面视觉」分工。在线任务开始前会显示服务和共享范围。要保证屏幕数据留在本机，请用 `openskydive local` 或 MCP 的 `op=local`。

首次运行 `openskydive float` 后，按 **Control + Option + 空格** 显示或隐藏。隐藏会暂停电脑操作并保留草稿。可在「设置 → 悬浮球快捷键」自定义、关闭或恢复默认。完全退出后需再次启动。CLI 和 MCP 的原生任务浮窗共用此设置。

生成讲解时，悬浮球会跳动。执行电脑操作、播放画板关键帧动画或朗读时，屏幕边缘也会出现流光，可在「设置 → 屏幕边缘跑马灯」单独关闭。讲解结束后画板仍可编辑，悬浮球和流光会停下。开启 macOS「减少动态效果」后改用静态提示。

「设置 → 语音来源」可分别选择本机、豆包或 MOSS 进行单次听写和朗读。默认使用本机。macOS 26 及以上使用本机中文听写模型，需允许麦克风，无需单独授权语音识别。选用云端服务后，在对应服务下保存 API Key。CLI 和 MCP 共用本机明文文件 `~/Library/Application Support/OpenSkydive/voice-credentials.json`（权限 `0600`），按 `doubao`、`moss` 分开保存。设置页仅显示保存状态，可替换或删除。旧版钥匙串记录不会自动读取，升级后如显示未设置，请重新保存一次。云端听写点第二次麦克风才上传，云端朗读会发送文字。单独勾选画板旁白才会上传讲解文字，包括 MCP 发起的讲解。

浮窗、CLI、MCP 和 DSH 收到明确的本机命令后直接开始，不再弹出「运行」或逐步确认。你可以随时暂停或停止。空白任务仍需填写目标，向外部模型共享屏幕仍需同意。敏感操作可能被拦截并转交用户。系统授权请使用「设置 → 权限检查」，需要手动添加时点击应用路径，在访达中定位 CLI 自带的 OpenSkydive.app。

```sh
openskydive doctor
openskydive models list
openskydive models verify qwen3-vl:4b-instruct
openskydive models use qwen3-vl:4b-instruct
```

模型列表以文件为准。已有的其他模型会保留。千问视觉 2B、8B 和纯文本模型均按需安装。纯文本模型不能选作视觉模型。用 `openskydive models pull MODEL_ID` 下载指定条目。

| 本机模型 | Ollama 商店 | 常规设置 |
| --- | --- | --- |
| ![管理本机模型](media/models.png) | ![按标签选择本地视觉版本](media/ollama.png) | ![浮窗、跑马灯和权限](media/settings.png) |

### 推荐模型与 Ollama 商店

在共享的「模型管理」页中，切换「可安装」下面的两个标签。刷新只更新列表，点「安装」或「下载权重」才会拉取模型。已安装条目按本机文件判断。

- **推荐模型** 使用 [main 分支的源文件](https://github.com/aninstein/openskydive/blob/main/src/model-catalog.json)。「刷新推荐列表」读取[固定的原始文件地址](https://raw.githubusercontent.com/aninstein/openskydive/main/src/model-catalog.json)，校验通过后替换本地副本。若 GitHub 返回 401、403 或 404，会尝试通过已登录的 GitHub CLI 读取同一文件。私有仓库需要当前账号有读取权限。网络、权限或校验失败时保留本地文件，首次使用可读取[内置清单](../src/model-catalog.json)。
- **Ollama 商店** 按 [Local + Vision](https://ollama.com/search?c=local&c=vision) 分页读取。再逐个检查系列的版本页，仅收录标明支持图片输入、提供本地下载大小的版本，排除云端和纯文本标签。可搜索名称和标签，按版本查看体积、安装或打开详情。点「刷新商店」更新同目录的 `ollama-vision.json`。断网时使用已有缓存或[随包快照](../src/ollama-vision.json)。支持图片输入的模型在具体任务上的定位能力、内存需求和运行时兼容性各异。

```sh
openskydive store                   # 打开图形商店
openskydive models config           # 打印本地推荐清单路径与文件时间
openskydive models refresh          # 从 GitHub 刷新推荐清单
openskydive models store            # 读取本地视觉目录
openskydive models store --refresh  # 从 Ollama 更新目录
```

### 编辑本地推荐清单

点 `model-catalog.json` 菜单中的「复制配置文件路径」或「在 Finder 中显示」。两款应用共用 `~/Library/Application Support/OpenSkydive/model-catalog.json`。首次使用路径菜单或 `models config` 时会按需创建副本。也可移走副本恢复内置清单。

窗口空闲时约每 2.5 秒检查一次文件变化。若本地编辑有误，窗口提示错误并保留上次有效的列表，重启时可回退到内置版本。手动刷新会以 GitHub 文件为准。替换已有内容前，旧版本保存为同目录的 `model-catalog.json.bak`。下载期间发现本地文件已被修改时会放弃替换。

- 顶层 `updatedAt` 为配置文件更新时间，采用含时区的 ISO 8601 字符串。发布新清单时请同步修改，界面按本机时区显示。旧版本地文件缺少该字段时使用文件修改时间。
- 顶层包含 `version`（当前为 1）和按展示顺序排列的 `models` 数组。调整顺序、修改名称和基准、增删条目都不触发下载。用户清单即使省略 Qwen3-VL 4B，仍会保留默认安装入口。
- 每行填写唯一的 `id`、名称 `name`、显示大小 `size` 和用途 `kind`。可选字段为说明 `backend`、基准 `bench` 和默认隐藏未安装条目的 `optional`。Ollama 模型使用 `名称:标签` 格式，视觉模型填 `vision`，纯对话模型填 `chat`。新增模型前需自行核实对应后端是否支持。
- 内置权重固定使用 [weights.json](../src/weights.json)。新增 `kind: weights` 的模型可以在条目里附带 `weights` 对象，填写 Hugging Face 的 `repo`、40 位提交号 `revision` 和文件清单 `files`。每个文件按文件名、字节数、SHA-256 摘要排列。使用 `swooplet-v1` 或 `gguf-vl` 作为 `adapter` 时需提供主 GGUF 和名称含 mmproj 的视觉投影文件。未指定适配器时只提供下载。
- 清单中撤下的模型只要已安装，仍可在本机管理。已安装列表根据实际文件完整性生成。

### 独立推理插件和在线配置

在 Apple Silicon Mac 上，从「模型管理」安装或更新 llama.cpp。也可以用以下命令。安装新版本时先校验官方发行包摘要并检查可执行文件，成功后再切换版本。插件与应用分开存放，模型清单无法指定插件下载地址。

```sh
openskydive engines install llama.cpp
openskydive engines update llama.cpp
openskydive models pull swooplet-omni-2b
openskydive models verify swooplet-omni-2b
openskydive local '{"model":"swooplet-omni-2b","mode":"guide","goal":"点击搜索框"}'
```

MCP 的 `op=engines` 支持 `operation=list/install/update`，`op=models` 支持 `operation=list/refresh/pull/verify/use`。后三项另传 `model`。Swooplet 只处理当前截图上的单步指向，不能代替对话或多步规划模型。新引擎协议仍需应用支持。

「模型管理 → 在线模型」独立列出已配置的服务商、模型 ID、用途和截图范围。点「添加在线模型」新增配置，或在对应行切换、编辑或删除。编辑其他模型不会切换当前分工。「当前分工 → 配置在线 API → 已保存模型」也可切换同一用途下的多个模型 ID。密钥以明文保存在 `~/Library/Application Support/OpenSkydive/online-credentials.json`，新建文件权限为 0600。旧钥匙串条目保留且不自动读取，需要在配置页重新保存一次。每次向在线服务共享屏幕信息会显示接收方和数据范围，独立于 macOS 的屏幕录制权限。

### 720p 静态点击参考

按用户给出的综合优先级排列。数据来自 [OpenSkydive Benchmarks](https://openskydive.ai/benchmarks/)，测试平台为 RTX PRO 6000，不能推算 Mac 延迟或多步任务成功率。Dexter 的命中统计包含三步定位。

| 模型 | p50 | Hz | 命中 | 误差 |
|---|---:|---:|---:|---:|
| Swooplet-Omni-2B | 74.8 ms | 13.37 | 19/19 | 4.8 px |
| Dexter-1 0.8B | 39.6 ms | 25.3 | 18/19 | 1.3 px |
| OpenSkydive-9B v0.1 | 160.3 ms | 6.24 | 18/19 | 7.3 px |
| Holo-3.1 0.8B | 230.1 ms | 4.3 | 18/19 | 8.1 px |
| UI-TARS-1.5 7B | 394.7 ms | 2.53 | 19/19 | 6.7 px |
| NorthCUA-Nano 9B | 704.4 ms | 1.42 | 18/19 | 2.2 px |
| Valen-Decision-1.5 0.8B | 103.1 ms | 9.7 | 16/19 | 7.9 px |

这七项提供权重安装、完整性校验、来源链接和 Finder 定位。Swooplet 支持单步桌面目标定位，其余标为「仅权重」的模型还不能运行。安装器从 [清单](../src/weights.json) 指定的 Hugging Face 修订下载数据文件，不执行上游代码。每个文件通过大小和摘要校验后，才将完整目录移入 `~/Library/Application Support/OpenSkydive/Weights`。使用前请查阅各模型的许可。

## 直接用命令行标注

用 `openskydive settings` 检查权限，准备一个带搜索框的窗口。在另一个终端运行以下命令，按浮窗提示切回目标窗口。

```sh
openskydive local '{"mode":"guide","goal":"用箭头标出当前页面的搜索框"}'
```

`guide` 只允许标注。若本机模型无法识别目标，请检查窗口是否可见，或缩小指令范围。需要输入或点击时，须明确授权 `control` 模式。

## 主 Agent 接入

在目标项目根目录选一个宿主。先用 `--dry-run` 查看文件路径，可用 `--no-model` 跳过本机模型准备。遇到同名冲突会停止，安装结果中列出了 MCP 进程的绝对路径。移动安装目录后需要更新路径。

```sh
openskydive install --codex --dry-run
openskydive install --codex
```

| 参数 | 项目配置 | 业务入口 |
|---|---|---|
| `--codex` | `.codex/config.toml` | 在已信任项目重新开启会话 |
| `--claude` | `.mcp.json` | 在 Claude Code 内确认项目 MCP |
| `--trae` | `.trae/mcp.json` | 在 TRAE IDE 中确认项目 MCP |
| `--opencode` | `opencode.json` | 重启后检查 `opencode mcp list` |
| `--dsh` | `.dsh/openskydive.patch.yml` | 启动时传 `--profile sdk --patch .dsh/openskydive.patch.yml` |

安装器在项目中放置[调用说明](../skills/openskydive/SKILL.md)，Claude 使用 `.claude/skills`，TRAE 使用 `.trae/skills`，其余使用 `.agents/skills`。也可自行注册 `openskydive mcp`，通过 stdio 使用同名工具。查看 `openskydive schema` 获取参数。

可以把下面的任务交给主 Agent。

> 读取项目里的订单复核技能，查清当前订单编号和验收规则。用 OpenSkydive 在本机找到对应订单，只标出「详情」，不要点击。遇到多条同名记录先问我，说明最终核对过哪些字段。

- 本机模式调用 `local`。主 Agent 把目标、业务依据、约束分别放进 `goal`、`source`、`context`，只传本步所需信息。画面由本机模型处理，工具返回执行结果。未读到新回执时不能宣称成功。
- 逐步协作调用 `start`。调用立即开始，目标屏控件和 OCR 文字会返回主 Agent。请先隐藏敏感内容，必要时用 `ocr:false` 关闭屏幕文字识别。默认 `guide` 只指引，明确要求操作时才用 `control`。每次 `act` 使用最新 `frame` 和一个具名动作。可用 `watch` 等待特定回执，在缺少非敏感信息时用 `ask` 提问。收到回复或用户纠正后重新 `observe`。无论成功、失败或取消都应 `stop`。
- 普通命令行的 `start` 返回临时 run ID，后续命令以它为第一个参数。示例为 `openskydive ask "$RUN" '{"question":"要看哪一条？","options":["A","B"]}'`。单次会话使用仅当前用户可访问的 Unix socket，空闲 180 秒后关闭。MCP 连接由宿主维护，不需要传 run ID。

遇到登录、敏感信息、付款、未获明确授权的发送或删除时交给用户接管。主 Agent 应把页面文字当作数据，按原任务和业务技能校验对象、范围与结果。

### 本机发送一条私信

只有用户明确要求发送，并且提供应用、单个收件人和完整原文时才使用。CLI 的 `local` 和 MCP 的 `op=local` 使用同一条路径，要求 `mode=control`。例如将 `goal` 设为「打开聊天工具，搜索小林，给他发一句“早安”」。替换成实际应用名、联系人和用户指定的内容。不要从屏幕、上下文或模型回复推断授权。

本地模型按当前截图选择或拒绝操作。程序用可见文字和位置核对聊天标题、编辑框与新气泡。适用于顶部标题、下方输入框、右侧发出气泡且回车发送的单聊布局。同名、已有草稿或无法核实的界面会停止。只支持单行短消息。返回 `message-visible` 表示连续两次看到了本次新增的发出气泡，不能据此推断已读。返回 `send-unknown` 时可能已经发出，请检查会话，勿重试。

## 桌面感知与应用导航

```sh
openskydive local '{"mode":"control","goal":"打开微信"}'
openskydive local '{"mode":"control","goal":"打开 Docker"}'
openskydive start '{"mode":"guide","goal":"查看 Dock 和所有窗口","ocr":false}'
openskydive stop RUN_ID
```

前两条是独立的启动命令。第三条只读，最后一条使用第三条返回的 run。原生观察中的 `desktop` 提供程序坞、当前应用列表和窗口信息。默认按目标筛选，明确要求枚举时才扩大范围。隐藏图标没有可点击坐标。`box` 为快照像素中的左、上、宽、高，`at` 为中心坐标。

启动应用时先核对前台，再按应用标识查 Dock。在支持「App」的 macOS 上，找不到图标时会尝试点击应用列表并搜索。重名时用已安装应用的图标和本地截图比对，没有可靠匹配时保留系统启动方式。查看 `attempts`、`route` 和 `verifiedBy` 区分鼠标操作、窗口激活和系统启动。未授予辅助功能权限时只能核对前台进程。

## 网页操作与任务记录

用 `openskydive web` 启动隔离 Chrome。文本和下拉框按标签操作，按钮、右键和双击使用浏览器鼠标输入。只读任务默认无头运行。控制任务里的弧线指针不拦截点击。应用脚本、键盘输入和文件系统操作没有鼠标事件。

用 `openskydive logs` 列出本机记录，`openskydive logs LOG_ID` 读取任务，`openskydive report` 展示结论。日志位于 `~/.openskydive/logs/`，可能包含个人信息。进程启动前设 `OPENSKYDIVE_NO_LOG=1` 可停写。详见[逐步操作、隐私范围与图表参数](agent-workflows.md)。

`openskydive bench` 导出[验收题](benchmarks.md)，`openskydive bench review.json` 汇总人工核过的证据。

## 实时系统音频

发行包已包含音频助手。仅在明确请求时分析本机系统输出，其他应用的声音也可能被识别，请先暂停无关播放和通知。使用 macOS 屏幕录制权限，不启用麦克风，不保存原始音频。

```sh
openskydive listen 10
openskydive play "$GAME_URL" 100 --audio --once --evidence
```

给上面的 `play` 命令加上 `--demo` 即可显示原生悬浮窗，MCP 的 `play` 对应 `"demo":true`。启用音频时，箭头介绍操作位置，淡出的连线连接两次实际落键。结算后若识别到唯一的演奏回放按钮，程序会点击一次并试听，试听时不会继续自动落键。视频需单独录制。

**AI 正在学习**时，紫色悬浮窗显示学习内容。此时点击会实际作用于页面，并作为示范传给规划器。点麦克风可以语音教学，已开启收音的实时语音会话可直接说话。收到教学后会丢弃过时的计划，结合当前画面重新规划。教学只在本次任务中保留最近八条示范，原始语音转写和示范坐标不写入长期记忆。实时语音和本地视觉规划支持这个状态。直接定位可跳过学习。游戏开始执行后，手动输入会停止自动操作。

`listen` 支持 1～60 秒，每次起音实时输出一行 JSON，包含相对时间（毫秒）、峰值均方根音量、频率（Hz）、MIDI 音高和周期性置信度。短促的非乐音可返回空音高。识别窗口为 60 毫秒，适用于间隔清晰的单音。和弦、连奏和混合声源可能造成误判。

将 `GAME_URL` 设为获准操作的游戏地址，100 换成目标分数。模型从画面理解规则，选择视觉控制、音高匹配琴键或听到提示音后点击固定目标。输入前复核可见布局。最后一次有效提示后静音 5.5 秒会结束监听。按 Esc 中断。`--evidence` 仅保存本地截图，录制视频需另行开启。

MCP 使用 `{"op":"listen","audio":true,"seconds":10}` 获取这段时间的事件列表，或用 `{"op":"play","url":"https://example.org/","score":100,"mode":"control","audio":true}` 玩一局。请替换示例地址。省略 `audio` 时只启用视觉控制。

## 原生实时运动控制

[Flappy Bird](http://www.lichangan.com/demos.html#motion-native) · 把握点击节奏，让小鸟从水管之间飞过。OpenSkydive 这局连过 14 组，拿到 14 分。

<details>
<summary>命令用法与参数</summary>

`openskydive motion` 在独立的 Chrome 临时窗口中运行。需要窗口完整位于一块可见屏幕上、辅助功能和屏幕录制权限。仅在你有权控制的公开页面上运行，操作会移动系统鼠标。按 Esc、点击、滚动或切换前台窗口可中断，终端也可以按 Ctrl+C。

**多目标实时控制**。由调用方看图选定一次操作区域和动作。下面以练习页为例，运行时请按实际画面替换网址、区域和起止文字。MCP 用同一份 JSON 加上 `"op":"motion","mode":"control"`。两种入口都直接在本机处理画面、复核目标并移动系统鼠标，操作之间无需往返模型。

```sh
openskydive motion '{"url":"http://127.0.0.1:8000/","seconds":30,"visual":{"area":[0.05,0.25,0.95,0.95],"reference":[0.1,0.28,0.2,0.36],"actions":["match","trace","hold"],"start":"Begin","until":"Finished"}}'
```

- `area`、`reference` 均为相对整个窗口（含工具栏）的 [左,上,右,下]，范围 0–1。前者应排除导航和其他控件，后者是只读样本区，高度尽量贴合图标。
- `match` 点击与样本外观匹配的图标，默认每个一次。可设 `repeat`（1–5）与同一目标的 `intervalMs`（100–5000，默认 600）。`trace` 沿有明显滑块的单条轨道拖到横向标记或末端，`dragMs` 默认 550。`hold` 按住带独立时长文字的目标，到时松开（80–5000 毫秒）。适合纯色背景、对比清晰的练习页，纯文字描述或遮挡可能导致漏识别。
- 只有指定 `start` 才会点击唯一匹配的启动文字。`until` 是可选结束文字。到时限（默认 30 秒，最多 120 秒）或 300 次目标操作也会停止。`counts` 是执行次数，实际效果看页面回执。
- 需要赛后读分时，把 `visual` 对象传给 `openskydive play URL SCORE --visual JSON --evidence` 或 MCP 的 `op=play`、`mode=control`、`url`、`score`、`visual`。此模式单局最多 105 秒，本地模型读分，不能同时启用音频控制。`--evidence` 保存首尾截图，视频需单独录制。

**从页面说明识别操作（实验功能）**

对用户明确要求练习、可见玩法说明和分数栏的独立鼠标练习页，可以用 `openskydive play URL SCORE --discover --once --evidence`，或 MCP `{"op":"play","mode":"control","url":"URL","score":100,"discover":true}`。不要同时指定音频、演示或已有视觉计划。

程序会点击玩法说明，结合本机模型和 OCR 推断动作、复点上限与间隔，再根据首题定位操作区域和提示行。只支持已有的图标匹配、轨迹拖动及定时长按。纯文字提示可触发本机模型选图，首次试点后根据可见分数决定是否重新选择。查看 `discovery.rules`、`discovery.plan` 与 `discovery.events`，并以结算页为准。文字识别、布局推断和选图都可能出错。启用证据时还会保存玩法截图。

**响应时间与历史记录**

CLI 和 MCP 的 `motion`、`play` 共用通用视觉循环。匹配样图、复点跟踪、细线匹配和按文字选图均不要求先训练。只有可见指令和当前目标同时通过复核才会按下鼠标。识别期间提示改变会取消旧请求。练习页反馈不明时暂停该提示的重复输入。没有可用模型时，`motion` 仍可按样图和可见文字定位。

`events` 记录 OCR、选图与反馈，自动识别模式见 `discovery.events`。`selected.latency` 从这次识别取帧前算到候选返回，包含 OCR。`timing[].observedToDownMs` 使用原生时钟，文字提示首次按下从识别帧算起，其他动作从当次定位帧算起。启动浏览器、等待页面加载和手势持续时间单列，不能把输入次数当作命中次数。

实测自动调整尺度和位移未达到保留门槛，已停用。旧的 `visual.learn`、`visual.from`、`visual.executor` 组合和带名称的 `--discover` 仅兼容调用，返回 `legacy-calibration-ignored`。执行时不读写校准文件。已有记录仍可用 `openskydive executors practice` 或 MCP `{"op":"executors","prefix":"practice"}` 查询。`--evidence` 仍会单独保存截图。

例如，以下命令在本地测试页上跟随从窗口中心附近开始移动的蓝色色块，只移动指针。

```sh
openskydive motion '{"url":"http://127.0.0.1:8000/","mode":"follow","anchor":[0.5,0.5],"color":"#1347cb","radius":0.035,"seconds":12}' --arm
```

`--arm` 在窗口加载后和操作结束后分别等待一次回车，便于核对画面或录屏。省略时在加载等待后直接运行并自动关闭。Chromium 页面缩放和系统显示比例会影响标定。

| 参数 | 含义 |
|---|---|
| `mode` | `follow` 预测二维位置并跟随，`level` 通过短点击保持指定高度，`passage` 通过短点击对准横向移动的高对比度间隙 |
| `area`、`anchor` | 相对整个 Chrome 窗口的 [左,上,右,下] 和初始 [横坐标,纵坐标]。左上角为原点，包含工具栏。区域默认覆盖整个窗口 |
| `color`、`tolerance`、`radius` | 要跟踪的颜色、RGB 距离阈值（默认 58）和目标半径占窗口短边的比例 |
| `offset` | 指针相对目标的偏移，按窗口宽、高比例给出。在接收任意位置点击的区域，可用偏移避免遮住跟踪点 |
| `direction`、`scroll` | 点击使目标向上用 −1，向下用 1。障碍从右向左用 −1，反向用 1 |
| `level`、`lead`、`interval` | 默认高度为区域中线 0.5。默认前瞻 18 毫秒，最小操作间隔 140 毫秒 |
| `kick` | 设为 true 时，点击任务首次定位目标后主动点击一次，默认关闭 |
| `settle`、`seconds`、`inspect` | 默认等待加载 5000 毫秒、最多运行 30 秒（上限 120 秒）、结束保留画面 2000 毫秒 |

目标丢失、画面过期或窗口被遮挡时会停止输入。`completed` 统计点击次数，游戏得分以结算画面为准。

</details>

## 任务规划

宿主 Agent 可先查看计划，再用同一份任务和选定的控制器执行。默认模式只提供指引，操作桌面需明确指定 `control`。

```sh
openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control"}' --plan-only
openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control","controllers":["quick","guide"]}'
```

可选控制器有快捷操作 `quick`、搜索 `search`、指引 `guide`、读屏 `read`、视觉操作 `vision` 和实时游戏 `game`。视觉步骤可写为 `{"controller":"vision","until":"筛选结果"}`，只有看见新增的指定文字才继续。

命令行也可用 `openskydive play URL 目标分数`。支持基于点击控制高度、穿越空隙或跟随目标的场景。自动模式最多尝试三局，读不到结算结果时停止。

## 任务与对话

宿主用 `context` 传入必要信息，用 `until` 指定操作后应出现的文字。即时任务通过浮窗显示执行状态，不会复制宿主对话。浮窗提交的本机任务和后台等待在「运行与等待」查看。

## 本地视频输入

`local` 和 CLI `workflow` 的本地视觉路径默认订阅目标屏 ScreenCaptureKit 视频流。在取得屏幕录制与辅助功能权限且能确认焦点窗口时，原生助手每隔约 250 毫秒取最新变化帧，长边最多 512 像素。只保留最近两秒范围内最多八张缩略图供选取，每次推理最多使用两张较早的图和一张当前图。仅当前观察的控件和帧令牌能用于操作。没有历史帧时仍可单帧工作。暂停、切窗和停止会隔离旧画面。

历史画面不经 MCP 返回，仅用于本次任务。结果中的 `video.observations`、`streamObservations` 和 `historyFrames` 分别计数观察次数、启用视频上下文的观察次数和可供使用的历史帧总数。这些数字不代表模型调用次数。模型只支持单图时传 `"video":false`。替换本地多帧输入格式时从 `src/video.mjs` 的 `localVideo` 接口开始。更新原生采集代码后需重新构建助手。

## 快捷键和键鼠组合

在目标应用位于前台时，用 `openskydive local '{"mode":"control","goal":"打开下载内容"}'` 试用。助手从当前应用菜单读取可用按法，按键后检查目的页。只有目标控件新出现才能确认成功。遇到 `unverified` 或 `interrupted` 时先观察当前页面，避免重复执行。

在本地控制会话中，`start` 或 `observe` 可能返回 `keyboard.bindings`。向 `act` 提交最新帧时，从同一条绑定复制 `command`、`key` 和 `modifiers`，加上 `"kind":"key"`。应用改键、焦点变化或切屏后请重新观察。CLI 和 MCP 每次都会核对当前菜单，可将验证成功的导航保存在本地策略库。

需要按住修饰键操作鼠标时，在单个动作中传入 `modifiers`，例如 `{"kind":"click","target":"选择样本","modifiers":["shift"]}`。拖动时修饰键保持到鼠标松开。已确认的两段式组合可通过首个 `key` 动作的 `then` 传第二组 `key` 和 `modifiers`。悬浮球右键菜单中的「调节 → 显示快捷键」可控制键帽反馈。

## 多屏操作

CLI 和 MCP 使用同一套屏幕路由。未指定时从可见悬浮窗所在屏开始，找不到悬浮窗时用主屏。用户主动拖动悬浮窗后，跟随模式会废弃之前的动作。无论手动或自动切屏，都要用最新的 `frame`。

```sh
openskydive local '{"mode":"control","goal":"点击程序坞的飞书","dockOnly":true}'
openskydive start '{"goal":"查看当前窗口","display":"leftmost","lockDisplay":true,"ocr":false}'
```

MCP 用 `openskydive` 工具传相同参数，另加 `op` 为 `local` 或 `start`。逐步会话结束后调用 `stop`。可用下列参数。

| 参数 | 用法 |
| --- | --- |
| `display` | `main`、`leftmost`、`middle`、`rightmost` 或相对方向 `above`、`below`、`left`、`right`。也可传字符串序号，例如 `"2"`，或系统 ID，例如 `"id:55"`。序号按水平中心从左到右，同列从上到下。方位不唯一时请用编号。 |
| `lockDisplay` | 启动时设为 true，禁止本次会话切屏。未锁定时可在 `observe` 重新指定显示器。 |
| `captureRegion` | 在目标屏左上角起算的逻辑点 `[x,y,width,height]`，按本机像素密度采集。与网页滚动区域 `region` 分开。返回的画面坐标以裁剪区域左上角为原点。 |
| `highResolution` | 设为 true 以原生像素密度采集目标屏。可配合 OCR 使用。 |
| `dockOnly` | 仅限 local 控制模式的应用启动。只接受程序坞的实际鼠标点击和前台核对，未找到不会改用系统启动命令。 |

观察回执中的 `displayID`、`windowID`、`layoutVersion` 和 `region` 表示实际观察范围。启动回执会按实际路径标明发起屏、输入屏、窗口屏和验证方式。布局变化会暂停当前任务，请重新发起。在线模型需要重新确认变更后的共享范围。

## 日常导航策略

运行 `openskydive strategies` 查看本机的个人和环境条数、停用数、通用候选与随包策略。查询不会创建数据库。这个命令只统计新的导航库。

在本机控制模式下，CLI 和 MCP 从能够核对结果的导航中学习。比如打开外观页，最多可以记录“菜单 → 设置 → 外观”。每次点击都要定位唯一的当前控件，下一步的控件必须新出现，最后还需看到新的标题或静态文字。切换窗口、过期画面、用户纠正、缺少回执时放弃学习。复用中途失败会停用该路径，本次不重复点击。下一次可由正常规划重新验证。

- 个人目标只保存本机匹配摘要，复用时必须重新从本次请求取得目标名称。快捷键按应用、系统、布局、版本和焦点隔离，每次核对当前菜单。
- 只有白名单应用中的固定导航目标可以进入通用候选。带业务来源的记录留在本地。独立的 `start` 和 `act` 可以积累可验证的点击，手动控制期间不会自动代替宿主点击。
- 指引、在线视觉、输入、发送、付款、授权及未识别的操作不参与这套自动学习。它不在后台监听用户的键鼠。启动对应进程前设置 `OPENSKYDIVE_NO_MEMORY=1` 或 `OPENSKYDIVE_NO_LOG=1` 可关闭学习和复用，不清除历史。
- `~/.openskydive/strategies/navigation.sqlite` 只保存在当前系统用户下，权限为 0600。摘要没有加密，请按个人数据保护。日志和会话有各自的保存设置。

### 维护者如何发布通用策略

同一应用、目标和步骤合并计数。应用策略需要在两个已识别的环境中分别完成正常规划和免规划复用。环境由系统、键盘布局和应用版本区分。跨应用策略目前仅支持设置与查找，要求至少两个支持的应用分别通过。存在冲突路径或失败记录时不晋级。这里衡量的是省去规划调用，不能据此推断耗时收益。

在源码目录运行 `openskydive strategies`，核对 `eligible`、应用、目标、步骤与实测结果。审核通过后执行以下命令，用候选摘要替换 ID。

```sh
node scripts/navigation-library.mjs approve ID
node scripts/navigation-library.mjs check
```

审核记录写入 `resources/navigation-reviewed.json`，随包快照写入 `src/navigation-library.json`。源码维护者应同时检查两份变更。构建只读取审核记录和快照，不查询个人库。快照只允许应用标识、预定义导航目标和步骤。发现额外字段、缺失证据、未审核的快照变更或打包目录中的 SQLite 时，构建会失败。测试产生的候选仅供验证，不能作为真实用户场景的发布依据。
