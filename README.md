<p align="center">
  <a href="https://www.openskydive.cn/"><img src="brand/light.svg" width="72" height="72" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="https://www.openskydive.cn/">官网</a> · <a href="https://www.openskydive.cn/docs.html">产品文档</a> · <a href="#skydive-和-openskydive-有什么区别">架构对比</a> · <a href="#快速开始">快速开始</a> · <a href="#自然语言导航评测">导航评测</a> · <a href="docs/demos.md">能力展示</a> · <a href="docs/cli.md">MCP 与 CLI</a> · <a href="README.en.md">English</a>
</p>

**让 AI 操作你的 Mac。** OpenSkydive 通过 MCP 和 CLI 识别屏幕上的控件、操作键鼠，再看一遍屏幕，确认任务是否完成。

[![播放 OpenSkydive 项目介绍，1 分 36 秒。演示在编辑器中搜索代码、MCP 与 CLI 架构，以及如何验证操作结果。](docs/media/intro.webp)](https://cdn.jsdelivr.net/gh/aninstein/openskydive@v1.4.1/docs/media/intro.mp4)

**[▶ 项目介绍 · 01:36](https://cdn.jsdelivr.net/gh/aninstein/openskydive@v1.4.1/docs/media/intro.mp4)**　[PyCharm 源码讲解完整版 · 07:26](https://www.openskydive.cn/)　[下载短片](docs/media/intro.mp4)

按下快捷键之后，怎么知道全项目搜索真的打开了？短片用这个例子讲解 OpenSkydive 如何观察窗口、复用学过的操作，再检查搜索面板是否出现。**AI 中文解说，内嵌中文字幕。**

- [接入 MCP](#接入-mcp)，让 Codex、Claude Code 等智能体规划任务，调用 OpenSkydive 操作 Mac。
- [使用 CLI](#使用-cli)，从终端或脚本执行任务。可以先让它用箭头标出搜索框，暂不点击。

## Skydive 和 OpenSkydive 有什么区别？

Skydive 由 ChatGPT 的实时模型直接判断下一步。OpenSkydive 让 Codex、Claude Code 等宿主 Agent 保留项目上下文，通过 CLI 或 MCP 操作 Mac。默认复用宿主模型规划，按步骤核验实际结果。需要实时交互时可选 Live。

<picture>
  <source media="(max-width: 740px)" srcset="docs/media/skydive-comparison.mobile.zh.svg">
  <img src="docs/media/skydive-comparison.zh.svg" alt="Skydive 将桌面视频和语音传给 OpenAI 实时模型。OpenSkydive 让宿主 Agent 通过 CLI 或 MCP 调用同一个执行引擎，可选 Live 进行实时交互，再把结果交还宿主。">
</picture>

## 快速开始

适用于 Apple Silicon Mac 和 macOS 14 及以上版本。原生执行器和音频助手已预编译，无需拉取源码或安装 Xcode。

### 安装宿主插件

已安装 CLI 的用户可直接使用 [OpenSkydive 本机插件](plugins/openskydive/README.md)。在仓库根目录运行 `codex plugin marketplace add "$PWD"`，再运行 `codex plugin add openskydive@openskydive-local`。在新会话选择 OpenSkydive，可使用桌面指引、画板、任务调度和工作记忆。每个宿主只启用一个入口。

在 Codex、Claude Code 或 TRAE CLI 中使用[独立插件包](https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-plugins-1.4.1.tar.gz)，或下载 [DSH 原生插件](https://github.com/aninstein/openskydive/releases/download/v1.4.1/dsh-openskydive-1.4.1.tgz)。无需先安装 CLI。 [**按宿主查看安装命令 →**](docs/plugins.md)

### 共享悬浮窗和设置

可选用 `openskydive config` 配置 Live 模型，`openskydive float` 打开浮窗，`openskydive settings` 调整快捷键、语音和画板。

### 安装 CLI

Homebrew 自带 Node.js 运行环境。

```sh
brew install aninstein/tap/openskydive
```

也可以用 npm 直接安装 GitHub 发行包，需要 Node.js 22.19+。

```sh
npm install -g https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-1.4.1.tgz
```

安装后运行 `openskydive doctor` 检查权限。使用 Live 时再按[配置指南](docs/cli.md#选择一个-live-模型)填写接口协议、服务地址、模型 ID 和 API Key，也可从推荐列表填入后修改。安装命令不会自动下载模型。

[下载与校验](https://github.com/aninstein/openskydive/releases/tag/v1.4.1) · 当前发行包采用本机临时签名，尚未通过 Apple 公证。请从官方发行页获取并核对 SHA256SUMS。

### 接入 MCP

安装 CLI 后，在终端切换到项目根目录。以 Codex 为例，执行以下命令注册 MCP 服务、安装[项目指令](skills/openskydive/SKILL.md)并检查环境。

```sh
openskydive install --codex
openskydive doctor
```

第一条命令可加 `--dry-run` 预览变更。使用 Claude Code、TRAE IDE、OpenCode 或 DSH 时，将 `--codex` 分别换成 `--claude`、`--trae`、`--opencode` 或 `--dsh`。其他支持标准输入输出的 MCP 客户端可直接启动 `openskydive mcp`。[查看各宿主的启动方式](docs/cli.md#主-agent-接入)

重新打开项目会话，准备一个带搜索框的网页，向智能体发送以下请求。

> 请用 OpenSkydive 在本机用箭头标出当前页面的搜索框，不要点击或输入。

### 使用 CLI

宿主模式只需检查权限。以下独立视觉任务示例需要配置 Live。

```sh
openskydive config
openskydive doctor
openskydive settings
```

打开一个带搜索框的网页，在终端执行以下命令，按提示切回网页。

```sh
openskydive vision '{"mode":"guide","goal":"用箭头标出当前页面的搜索框"}'
```

箭头应指向搜索框，框内文字保持不变。运行 `openskydive schema` 查看可用参数。

## 在 IDEA 里读懂 Erupt 登录源码

密码正确，为什么还拿不到登录令牌？OpenSkydive 先学习当前编辑器界面，再用鼠标跳转到方法定义、返回调用处。透传画板同步标出密码校验、二次验证和令牌签发。

[![播放 75 秒全屏实录 · 在 IDEA 里读懂 Erupt 登录源码](docs/media/erupt-login.webp)](http://www.lichangan.com/assets/erupt-login.mp4)

[▶ 播放 75 秒全屏实录](http://www.lichangan.com/assets/erupt-login.mp4) · CLI + MCP 1.4.0 · 本地脚本同步鼠标操作与预生成旁白，画面一镜到底。

## LiveClick · 15 道鼠标挑战

**本局 819 / 820 分。** 8 道点击题里，40 个目标各命中三次，零误点。4 道滑轨和 3 道长按全部得分。唯一扣分的一题要求在 44% 处松手，实际停在 44.1%。

[![从点击汉字切换到沿 S 形滑轨拖动西瓜，再按住圆环 1 秒](docs/media/liveclick.gif)](docs/media/liveclick.mp4)

[**完整录屏 · 1 分 17 秒**](docs/media/liveclick.mp4) · [结算截图](docs/media/liveclick-result.png) · [滑轨与长按明细](docs/media/liveclick-gestures.png) · [挑战规则](examples/LiveClick/README.md)

旧版演示中，本机 Qwen3-VL 4B 选择操作策略，控制器根据截图识别目标、轨道和圆环，通过 macOS 鼠标事件执行。该控制器仅用于评测，未随 MCP 服务和 CLI 发布。动图节选自同一局的第 6 至 14 秒。

当前源码提供通用的[实时视觉控制](docs/cli.md#原生实时运动控制)，可通过 CLI 和 MCP 调用。上面的分数属于早期评测。

## 从 git clone 到 Erupt 后台填表

旧版演示中，本机 Qwen3‑VL 4B 在终端克隆 Erupt，在 IntelliJ IDEA 里点击构建，等 48 个 Maven 模块打包成功后部署容器。它在 Docker 点开容器确认状态为 `Running`，随后注册并登录 Erupt，在「系统管理 → 数据字典」里新增「配送方式」，保存并刷新核对。

[![打开 Erupt 数据字典，填写编码、名称和备注，保存后刷新列表](docs/media/erupt.gif)](docs/media/erupt.mp4)

**[播放系统录屏 · 2 分 40 秒](docs/media/erupt.mp4)** · [重启后重新登录核对 · 17 秒](docs/media/erupt-recheck.mp4) · [分段时间与评测条件](docs/benchmarks.md#录屏与核验)

01:47 查看 Docker，01:58 开始注册，02:17 进入后台填表。视频由 macOS 分窗口录制并剪辑。模型在限定的评测工具中选择操作。注册入口是本地扩展，登录页和数据字典是 Erupt 原生界面。

## 浏览器操作

> 用 Chrome 打开谷歌首页，搜索 SwiftUI，然后打开第一条搜索结果，边操作边讲解。

![实机录屏。箭头指向输入框，搜索建议展开后重新定位按钮，圈出并打开 Apple 开发者文档。](docs/media/browser.gif)

**[下载 32 秒原速录屏](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4)** · 上图以两倍速展示第一轮。完整视频还包含第二轮查找 Python 文档的过程。两轮都由本机执行器操作 Chrome。

## 更多示例

| 跨应用完成三轮选词 | 调整参数，实时查看图案变化 |
| --- | --- |
| ![LiveWord 三轮选词和完成回执](docs/media/visual-practice.gif) | ![本地视觉模型选择九片花瓣、青瓷配色和光带](docs/media/orbit.gif) |
| [13 秒实测回放](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) | [22 秒 Orbit Lab 录屏](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4) |

宿主智能体可用 `openskydive report` 将核对后的结果展示为文字、表格或图表。[工作流示例](docs/agent-workflows.md) · [评测范围](docs/benchmarks.md)

## 宿主接入和记忆

宿主可直接运行 CLI，或启动 `openskydive mcp` 调用同名工具。只需要宿主自己观察和决策时，用 `start`、`observe`、`act`、`stop`。需要 Live 看图时，用 `vision`。需要 Realtime 拆解任务时，用 `workflow`。旧的 `local` 只保留本机快捷操作，不能调用在线模型。可用 `openskydive schema` 查看参数。

```sh
openskydive models list
openskydive memory remember '{"bundle":"com.example.orders","text":"核对订单时先按日期筛选，再检查订单号"}'
openskydive memory recall '{"bundle":"com.example.orders","goal":"核对订单"}'
openskydive memory stats
```

MCP 工具 `openskydive` 接受同一组参数。将 `operation` 换成 `remember` 并将 `goal` 换成 `text` 即可写入。

```json
{"op":"memory","operation":"recall","memory":{"bundle":"com.example.orders","goal":"核对订单"}}
```

从同一项目目录启动 CLI 和 MCP。笔记按工作区和应用隔离，存放在 `~/.openskydive/memory/`。只记录可复用的简短操作规则，避免凭据、订单原文和私人内容。记忆不能授予操作权限。写入和检索本身不调用模型。宿主可读取检索结果，Realtime 规划时可能使用相关笔记。可用 `OPENSKYDIVE_NO_MEMORY=1` 关闭记忆。后台任务默认不调用在线推理，启用 `OPENSKYDIVE_LIVE_SCHEDULER=1` 后才允许调度器把任务说明和结果交给 Realtime。

## 模型与隐私

- 浮窗、CLI 和 MCP 共用[一个 Live 模型](docs/cli.md#选择一个-live-模型)。提交的文字、听写结果、相关记忆、控件及任务截图可能发送至配置的服务，密钥保存在 Mac 钥匙串。OpenSkydive-9B 需要独立的 HTTPS 网关和 API Key，服务会收到任务和带指针的画面。语音服务单独设置。
- CLI 和 MCP 默认把任务摘要写到 `~/.openskydive/logs/`。文字可能含私人信息。启动进程前可设 `OPENSKYDIVE_NO_LOG=1` 关闭新日志。
- 底层动作执行和权限检查留在 Mac。逐步协作模式经你同意后，可把主屏控件和识别出的文字交给主 Agent。开始前请收起敏感窗口，遇到登录、付款、发送或删除时请接管。

[架构](docs/agent-architecture.md) · [DSH 兼容插件](docs/compat.md) · [第三方声明](NOTICE.md) · [GPL v3](LICENSE)
