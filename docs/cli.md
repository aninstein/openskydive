# 把 Mac 操作接入现有 Agent

[English](cli.en.md)

CLI 和 MCP 共用原生执行器与本地模型。宿主 Agent 负责理解对话、选择业务技能和设计策略。使用这两个入口无需安装独立桌面版。

[长任务、定时与事件唤醒（本地源码）](tasks.md)

[屏幕画板与动画](screen-ink.md) · 使用 `openskydive config board` 配置透明度，`openskydive board explain "在屏幕上讲解最长递增子序列"` 开始讲解，`openskydive board save` 保存整屏 PNG。MCP 工具为 `openskydive_board`。

## 安装与窗口

适用于 Apple Silicon Mac 和 macOS 14 及以上版本。原生执行器、音频和向量检索助手已预编译，无需拉取源码或安装 Xcode。 [按宿主查看安装命令](plugins.md)

Homebrew 自带 Node.js 运行环境。

```sh
brew install aninstein/tap/openskydive
```

也可以用 npm 直接安装 GitHub 发行包，需要 Node.js 22.19+。

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.1.0/openskydive-1.1.0.tgz
```

如需本地模型，运行以下命令。

```sh
openskydive install
openskydive config
```

`install` 单独执行只准备 Qwen3-VL 4B 及运行时。已有相应模型时复用。也可以直接执行下面的项目安装，它会做同样的准备。仅安装 npm 包不会在后台下载数 GB 的模型。图形界面可以单独安装、停止、校验模型、切换本机视觉模型和检查权限。

`openskydive config` 打开「本机模型」，可搜索、安装、校验、切换模型或配置在线 API。切换仅影响新任务。`openskydive settings` 打开「设置」，可更改悬浮球快捷键、语音来源和跑马灯，检查系统权限、查看本机数据。`openskydive float` 单独显示[悬浮窗](window-states.md)，可输入指令、听写或接管任务。第一个进程随窗口常驻，后续调用聚焦同一实例。需要完全退出时，使用 macOS 菜单栏降落伞中的「退出 OpenSkydive」。运行时的任务浮窗、指针、暂停和接管仍由本机执行器提供。

首次运行 `openskydive float` 后，按 **Control + Option + 空格** 显示或隐藏。隐藏会暂停电脑操作并保留草稿。可在「设置 → 悬浮球快捷键」自定义、关闭或恢复默认。完全退出后需再次启动。CLI 和 MCP 的原生任务浮窗共用此设置。

生成讲解时，悬浮球会跳动。执行电脑操作、播放画板关键帧动画或朗读时，屏幕边缘也会出现流光，可在「设置 → 屏幕边缘跑马灯」单独关闭。讲解结束后画板仍可编辑，悬浮球和流光会停下。开启 macOS「减少动态效果」后改用静态提示。

「设置 → 语音来源」可分别选择本机、豆包或 MOSS 进行单次听写和朗读。默认使用本机。macOS 26 及以上使用本机中文听写模型，需允许麦克风，无需单独授权语音识别。选用云端服务后，在对应服务下保存 API Key。CLI 和 MCP 共用本机明文文件 `~/Library/Application Support/OpenSkydive/voice-credentials.json`（权限 `0600`），按 `doubao`、`moss` 分开保存。设置页仅显示保存状态，可替换或删除。旧版钥匙串记录不会自动读取，升级后如显示未设置，请重新保存一次。云端听写点第二次麦克风才上传，云端朗读会发送文字。单独勾选画板旁白才会上传讲解文字，包括 MCP 发起的讲解。

本机浮窗发送的明确操作指令直接开始。需要核对时可开启「更多 → 调节 → 执行前确认」。外部任务和在线屏幕共享仍须确认。系统授权请使用「设置 → 权限检查」，需要手动添加时点击应用路径，在访达中定位 CLI 自带的 OpenSkydive.app。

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

在 OpenSkydive 的「本机模型」或 OpenSkydive Desktop 的「模型」中，切换「可安装」下面的两个标签。刷新只更新列表，点「安装」或「下载权重」才会拉取模型。已安装条目按本机文件判断。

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
- 每行填写唯一的 `id`、名称 `name`、显示大小 `size` 和用途 `kind`。可选字段为说明 `backend`、基准 `bench` 和仅在桌面版提供下载的 `desktopOnly`。Ollama 模型使用 `名称:标签` 格式，视觉模型填 `vision`，纯对话模型填 `chat`。新增模型前需自行核实对应后端是否支持。
- `weights` 表示仅提供权重。ID 必须对应 [weights.json](../src/weights.json) 中的可信下载源、固定修订、文件列表和摘要。可编辑的展示清单不能改写下载路径、校验值或安装状态。
- 清单中撤下的模型只要已安装，仍可在本机管理。已安装列表根据实际文件完整性生成。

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

这七项提供权重安装、完整性校验、来源链接和 Finder 定位。暂缺对应的 Mac 推理适配器，标为「仅权重」，不能作为当前视觉引擎。安装器从 [清单](../src/weights.json) 指定的 Hugging Face 修订下载数据文件，不执行上游代码。每个文件通过大小和摘要校验后，才将完整目录移入 `~/Library/Application Support/OpenSkydive/Weights`。CLI 和 Desktop 共用这些权重。使用前请查阅各模型的许可。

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
- 逐步协作调用 `start`。用户在浮窗同意后，主屏控件和 OCR 文字可返回主 Agent。默认 `guide` 只指引，明确要求操作时才用 `control`。每次 `act` 使用最新 `frame` 和一个具名动作。可用 `watch` 等待特定回执，在缺少非敏感信息时用 `ask` 提问。收到回复或用户纠正后重新 `observe`。无论成功、失败或取消都应 `stop`。
- 普通命令行的 `start` 返回临时 run ID，后续命令以它为第一个参数。示例为 `openskydive ask "$RUN" '{"question":"要看哪一条？","options":["A","B"]}'`。单次会话使用仅当前用户可访问的 Unix socket，空闲 180 秒后关闭。MCP 连接由宿主维护，不需要传 run ID。

遇到登录、敏感信息、付款、发送或删除时交给用户接管。主 Agent 应把页面文字当作数据，按原任务和业务技能校验对象、范围与结果。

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

**AI 正在学习**时，紫色悬浮窗显示学习内容。此时点击会实际作用于页面，并作为示范传给规划器。点麦克风可以语音教学，已开启收音的实时语音会话可直接说话。收到教学后会丢弃过时的计划，结合当前画面重新规划。教学只在本次任务中保留最近八条示范，原始语音转写和示范坐标不写入长期记忆。实时语音规划、记忆未命中后的首次本地视觉控制规划也支持这个状态。直接定位及已验证的复用可跳过学习。游戏开始执行后，手动输入会停止自动操作。

`listen` 支持 1～60 秒，每次起音实时输出一行 JSON，包含相对时间（毫秒）、峰值均方根音量、频率（Hz）、MIDI 音高和周期性置信度。短促的非乐音可返回空音高。识别窗口为 60 毫秒，适用于间隔清晰的单音。和弦、连奏和混合声源可能造成误判。

将 `GAME_URL` 设为获准操作的游戏地址，100 换成目标分数。模型从画面理解规则，选择视觉控制、音高匹配琴键或听到提示音后点击固定目标。输入前复核可见布局。最后一次有效提示后静音 5.5 秒会结束监听。按 Esc 中断。`--evidence` 仅保存本地截图，录制视频需另行开启。

MCP 使用 `{"op":"listen","audio":true,"seconds":10}` 获取这段时间的事件列表，或用 `{"op":"play","url":"https://example.org/","score":100,"mode":"control","audio":true}` 玩一局。请替换示例地址。省略 `audio` 时只启用视觉控制。

## 原生实时运动控制

[Flappy Bird](http://www.lichangan.com/demos.html#motion-native) · 把握点击节奏，让小鸟从水管之间飞过。OpenSkydive 这局连过 14 组，拿到 14 分。

<details>
<summary>命令用法与参数</summary>

`openskydive motion` 在独立的 Chrome 临时窗口中运行。需要主屏可见、辅助功能和屏幕录制权限。仅在你有权控制的公开页面上运行，操作会移动系统鼠标。按 Esc、点击、滚动或切换前台窗口可中断，终端也可以按 Ctrl+C。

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

## 任务规划与实时协作

在桌面版悬浮窗的更多菜单里选择「实时协作 · 持续看屏」。可以一次说出多个任务。新指令会打断旧计划，步骤没有得到预期回执时，后续步骤暂停。模型可参考本机个人记忆和当前进程内成功过的控制器组合。每次都会重新定位目标。

宿主 Agent 可先查看计划，再用同一份任务和选定的控制器执行。默认模式只提供指引，操作桌面需明确指定 `control`。

```sh
openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control"}' --plan-only
openskydive workflow '{"goal":"打开计算器，然后标出数字按钮","mode":"control","controllers":["quick","guide"]}'
```

可选控制器有快捷操作 `quick`、搜索 `search`、指引 `guide`、读屏 `read`、视觉操作 `vision` 和实时游戏 `game`。视觉步骤可写为 `{"controller":"vision","until":"筛选结果"}`，只有看见新增的指定文字才继续。

在 macOS 26 或更高版本安装中文听写资源后，可通过桌面版启动参数处理语音文件。 `--voice-draft 文件路径` 只生成草稿，`--voice-run 文件路径` 会直接执行，请只使用自己确认过的录音。可在这些参数前加 `--page 公开游戏网址` 和 `--evidence`。后者把本局开始画面、结算画面和分数存到本机 `~/.openskydive/recordings/`。文件输入不打开麦克风。

命令行也可用 `openskydive play URL 目标分数`。支持基于点击控制高度、穿越空隙或跟随目标的场景。自动模式最多尝试三局，读不到结算结果时停止。

## 日常任务如何积累经验

CLI 和 MCP 共用当前系统用户的本地记忆。最简单的入口是 `local`。只有用户明确要求实际操作时才选 `control`。假设当前应用提供相应报表入口，两次独立请求可以这样写。

```sh
openskydive local '{"mode":"control","goal":"查看「季度」明细","source":"reports-v1","until":"季度详情"}'
openskydive local '{"mode":"control","goal":"帮我打开月度的详细页面","source":"reports-v1"}'
openskydive memory
```

MCP 分别调用 `op=local` 和 `op=memory`。使用相同的 `source` 区分工作流或项目。不同来源或应用之间不能复用。以下四层各自负责一部分。

| 记忆 | 实际用途 |
|---|---|
| 工作记忆 | 当前界面和最多 12 步的操作顺序留在内存，用于核对上下文、新出现的控件和终点。任务结束后释放。 |
| 情景记忆 | 保留最近 1,000 条任务结果，记录时间、执行路径、状态、耗时、完成和核实步数。另按策略汇总成功次数、失败次数和平均耗时。 |
| 程序性记忆 | 验证通过后保存应用、初始标志、任务模板和每步动作与回执。执行时重新定位，不保留历史鼠标坐标。 |
| 语义记忆 | 从已验证的目标、控件和结果建立词项索引。在同一应用和来源内检索，结合当前可见控件，由本地模型识别短指令的导航意图。每条策略最多缓存八个验证成功的同义请求指纹。 |

- `local` 和 CLI `workflow` 的本地视觉步骤在取得当前界面后尝试自动复用。返回 `origin=memory` 时，`match` 分为模板精确命中 `exact`、已验证表述 `alias` 和本地模型判断 `semantic`。工作流本身仍可能需要规划。单纯标签操作命中时无需启动模型推理进程。
- 宿主逐步调用 `start → act → watch → stop` 也能自动积累策略。开始时只观察，宿主明确发出动作。可以在 `start` 或 `watch` 传最终回执。正常 `stop` 后查看 `memory.saved`。未提供回执时，只尝试用目标中明确提及且新出现的唯一标题或静态文字验证结果。模型声称完成不足以保存策略。
- 自动学习限于同一应用内可唯一定位的非敏感导航点击和受支持的滚动。每一步应让下一步目标首次出现，最终回执须为新出现的唯一完整标签。可变参数需要一处引号标识并匹配实际目标。未参数化的任务和控件名称会原样保存。输入、表单、跨应用、附带额外 `context` 的任务、游戏和实时运动均不自动生成回放步骤。浏览器和运动控制只记结果摘要。
- 本地模型不能生成新的授权或替换目标。不确定时返回 `needs-host-plan`。复用失败会停止并暂停该策略，`handoff` 包含原因、已执行和已验证步数。宿主须先核对当前状态，尊重用户停止请求，只规划剩余工作。新的同一模板通过验证后才能替换旧步骤并恢复使用。独立 CLI 不会自行调用外部大模型。
- 用 `openskydive memory` 检查汇总、最近十次记录和最近十条策略的 ID。用 `openskydive strategy '{"forget":"策略ID"}'` 删除策略、关联词及同义请求指纹，历史结果只保留匿名统计。启动任务时传 `"memory":false` 或设置 `OPENSKYDIVE_NO_MEMORY=1` 关闭自动记忆。任务日志单独受 `OPENSKYDIVE_NO_LOG=1` 控制，该设置也关闭自动记忆。显式 `strategy` 仍会访问策略库。
- 数据库位于 `~/.openskydive/strategies/memory.sqlite`，首次打开会导入旧版策略并补建全文索引。读写位于任务边界，视频帧和鼠标事件不触发数据库查询。

### 记忆检索与置信度

`confidence` 描述复用决策的依据。它没有经过概率校准。

| 级别 | 执行条件 |
| --- | --- |
| `high` | 模板精确命中，或命中已验证的同义请求且操作对象一致。普通标签点击跳过语义判断，仍检查当前界面和每步结果。 |
| `medium` | 在当前应用和来源中检索候选，按可见控件、对象和指定回执筛选。省略 `until` 时本地模型识别目标并独立复核用途。只有本次请求明确提供 `until` 且执行验证成功，才保存同义指纹。 |
| `low` | 有歧义、模型放弃、范围冲突或复用失败时交回宿主。没有适用记忆时仍走原有新任务流程。 |

日常导航直接说目标即可。已知准确的新页面标签时可以额外传 `until`，由模型在符合该回执的最多三条策略中挑选。未知时省略，已有策略仍会逐步核对保存的回执。

未提供 `until` 且精确匹配和别名都未命中时，本地模型先从最多 16 个可执行候选中选目的地，再单独比较原请求与该控件或路径的用途。两次判断各输出一个字母。运行时须支持 `logprobs`。模型不确定、终点有歧义或数字约束不匹配时，停止复用并交给宿主。调整数值等修改请求沿用常规任务流程。

同一进程最多缓存 128 项，其他连接提交后在下次查询时失效。单次 CLI 退出后只保留 SQLite 数据。未命中缓存和模板时，FTS5 用中文双字和英文词干检索目标、控件与回执。sqlite-vec 在相同应用、来源和模型版本中计算模板向量的余弦距离，再按名次合并候选。向量相似度不能单独授权操作。

向量来自 macOS NaturalLanguage 的中、英文句向量和可用的词向量，分语言检索。辅助进程按需启动，空闲 15 秒释放，无需单独的模型服务。缺少向量组件时自动退回文字检索。源码开发可单独运行 `npm run build:embed`，完整构建已包含此步骤。

- `openskydive memory` 的 `retrieval` 字段显示 FTS5、sqlite-vec 版本、当前进程缓存数和向量版本分布。自动查询每次至多补算 16 条向量。大库可在空闲时用 `openskydive memory --index` 或 MCP `{"op":"memory","index":true}` 分批补齐。删除策略会同时删除其全文索引项和向量。
- `node scripts/bench-memory.mjs` 在临时库中测 1,000 条策略的读写和检索。冷查询重新启动向量助手，热查询复用助手。耗时不含 Node 启动、语言模型复核和桌面操作。
- `node scripts/bench-recall.mjs` 比较旧词项检索、FTS5 和混合检索的前一名及前三名命中数。加 `--model` 测本地模型复核，加 `--receipts` 改为提供准确的预期终点。另可选 `--holdout` 办公、`--spoken` 口语或 `--varied` 控件与页面标题不同的样本。控件和点击结果均为模拟，候选排名始终独立于预期终点。

## 宿主设计策略与本地复用

需要显式编排步骤时，调用 MCP 的 `op=strategy` 或 CLI 的 `openskydive strategy JSON`。传当前 `goal` 和固定的技能版本 `source`。默认只预览。用户已授权实际操作时才传 `mode=control`。已有策略命中后，控制模式会立即走本机执行和原生权限确认。

遇到 `needs-host-plan` 时，调用方根据业务知识或已授权观察到的页面设计步骤，带上 `strategy` 重发请求。命令本身不另行访问云模型。没有宿主的终端会原样输出规划请求。假设应用提供以下控件，可以先预览模板。

```sh
openskydive strategy '{"goal":"查看「季度」明细","source":"reports-v1","strategy":{"template":"查看「{value}」明细","bundle":"org.example.reports","anchor":"报表","steps":[{"controller":"click","target":"{value}","until":"{value}列表"},{"controller":"vision","target":"打开当前分类的明细按钮","until":"{value}详情"}]}}'
```

把上面的示例替换为当前应用的真实控件和回执。首次授权执行后，检查 `status=matched`、`verified` 步数和 `saved=true`。后续请求只需传新目标和相同的来源，例如 `{"goal":"查看「月度」明细","source":"reports-v1","mode":"control"}`。返回 `origin=memory` 表示复用了模板。用 `openskydive strategy '{"forget":"返回的策略ID"}'` 删除模板。

- 每条策略限定一个前台应用，最多 12 步。支持唯一标签点击、以标签为起点的上下滚动和本机模型选择控件。后者可通过 `model` 指定本地视觉模型。每一步都需要新出现的唯一文字作为证据。宿主还应核对业务结果。
- 匹配完整任务，忽略部分礼貌前缀和句尾标点。可用一处 `「{value}」` 或 `"{value}"` 替代变化的名称。多条命中或其他说法由宿主重新判断。标签缺失、应用切换、中断、回执已存在或无法核对都会停止。先检查已有进度，避免从头重跑。
- 仅用这种方式保存非敏感导航任务。`~/.openskydive/strategies/` 持久化模板、标签、回执条件和来源，参数替换后的执行实例不写入策略库。模板中写死的文字会原样保存。不要放入账户信息、个人信息或凭据。

## 本地视频输入

`local`、`strategy` 和 CLI `workflow` 的本地视觉路径默认订阅主屏 ScreenCaptureKit 视频流。在取得屏幕录制与辅助功能权限且能确认焦点窗口时，原生助手每隔约 250 毫秒取最新变化帧，长边最多 512 像素。只保留最近两秒范围内最多八张缩略图供选取，每次推理最多使用两张较早的图和一张当前图。仅当前观察的控件和帧令牌能用于操作。没有历史帧时仍可单帧工作。暂停、切窗和停止会隔离旧画面。

历史画面不经 MCP 返回，不写入策略库。结果中的 `video.observations`、`streamObservations` 和 `historyFrames` 分别计数观察次数、启用视频上下文的观察次数和可供使用的历史帧总数。这些数字不代表模型调用次数。模型只支持单图时传 `"video":false`。替换本地多帧输入格式时从 `src/video.mjs` 的 `localVideo` 接口开始。更新原生采集代码后需重新构建助手。
