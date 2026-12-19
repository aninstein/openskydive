<p align="center">
  <a href="http://www.lichangan.com/"><img src="brand/light.svg" width="128" height="128" alt="OpenSkydive"></a>
</p>

<h1 align="center">OpenSkydive</h1>

<p align="center">
  <a href="http://www.lichangan.com/">官网</a> · <a href="http://www.lichangan.com/docs.html">产品文档</a> · <a href="#快速开始">快速开始</a> · <a href="#自然语言导航评测">导航评测</a> · <a href="docs/demos.md">能力展示</a> · <a href="docs/cli.md">CLI 与 MCP</a> · <a href="https://github.com/aninstein/openskydive-desktop">独立桌面版</a>
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

OpenSkydive 是一款开源的实时语音 Mac 桌面助手，能帮你搜索、点击、输入并核对结果。你可以把它接入 Codex、Claude Code 等 Agent，也可以直接使用独立桌面版。

## LiveClick · 15 道鼠标挑战

**本局 819 / 820 分。** 8 道点击题里，40 个目标各命中三次，零误点。4 道滑轨和 3 道长按全部得分。唯一扣分的一题要求在 44% 处松手，实际停在 44.1%。

[![从点击汉字切换到沿 S 形滑轨拖动西瓜，再按住圆环 1 秒](docs/media/liveclick.gif)](docs/media/liveclick.mp4)

[**完整录屏 · 1 分 17 秒**](docs/media/liveclick.mp4) · [结算截图](docs/media/liveclick-result.png) · [滑轨与长按明细](docs/media/liveclick-gestures.png) · [挑战规则](examples/LiveClick/README.md)

本机 Qwen3-VL 4B 选择操作策略，评测专用控制器根据截图识别目标、轨道和圆环，通过 macOS 鼠标事件执行。控制器未随应用发布。动图节选自同一局的第 6 至 14 秒。

## 自然语言导航评测

用户只说「看看剩余电量」，无需指定结果页名称。OpenSkydive 从已验证的操作中选择路径，点击后核对页面。**140 条中英文请求中，113 条正确复用，27 条未点击。** 另外 72 条应放弃复用的请求中，误选 0 条。

![四组导航的正确复用率与复核耗时。常用导航 90%，办公导航 80%，播放器口语请求 80%，地图导航 65%。](docs/benchmarks/navigation.zh.svg)

本机 Qwen3-VL 4B 在模拟界面上完成回归测试。表中耗时为模型预热后的中位数，包含检索、本地判断和模拟回执。首次复核约 0.97 秒。计时不含语音识别和真实桌面操作。

[**完整 HTML 报告**](docs/benchmarks/report.html)（在 GitHub 点击「Download raw file」，下载后用浏览器打开） · [评测数据 CSV](docs/benchmarks/navigation.csv) · [测试方法与复现](docs/benchmarks.md#自然语言导航评测)

## 从 git clone 到 Erupt 后台填表

本机 Qwen3‑VL 4B 在终端克隆 Erupt，在 IntelliJ IDEA 里点击构建，等 48 个 Maven 模块打包成功后部署容器。它在 Docker Desktop 点开容器确认状态为 `Running`，随后注册并登录 Erupt，在「系统管理 → 数据字典」里新增「配送方式」，保存并刷新核对。

[![打开 Erupt 数据字典，填写编码、名称和备注，保存后刷新列表](docs/media/erupt.gif)](docs/media/erupt.mp4)

**[播放系统录屏 · 2 分 40 秒](docs/media/erupt.mp4)** · [重启后重新登录核对 · 17 秒](docs/media/erupt-recheck.mp4) · [分段时间与评测条件](docs/benchmarks.md#录屏与核验)

01:47 查看 Docker Desktop，01:58 开始注册，02:17 进入后台填表。视频由 macOS 分窗口录制并剪辑。模型在限定的评测工具中选择操作。注册入口是本地扩展，登录页和数据字典是 Erupt 原生界面。

## 浏览器操作

> 用 Chrome 打开谷歌首页，搜索 SwiftUI，然后打开第一条搜索结果，边操作边讲解。

![实机录屏。箭头指向输入框，搜索建议展开后重新定位按钮，圈出并打开 Apple 开发者文档。](docs/media/browser.gif)

**[下载 32 秒原速录屏](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4)** · 上图以两倍速展示第一轮。完整视频还包含第二轮查找 Python 文档的过程。两轮都由本机执行器操作 Chrome。

## 悬浮窗结果卡片

主 Agent 可以按任务编号读取本机日志，核对来源后用 `openskydive report` 把文字、表格或图表放到输入框上方。收起卡片后可以继续输入。[试用表单和结果卡片](docs/agent-workflows.md)

<img src="docs/media/result-panel.png" width="238" alt="悬浮窗中的图表与输入框">

[验收题与录制范围](docs/benchmarks.md)

## 能帮你做什么

- **带你找到入口。** 说「用箭头指出搜索框，先别点」，指针会移到目标附近，输入和点击由你完成。
- **替你操作窗口。** 说「切到练习窗口，按每轮出现的单词选按钮」，它会逐轮读取画面，点击对应按钮，最后检查完成提示。
- **按项目规则办事。** 比如复核订单时，主 Agent 从项目技能中读取核对规则，把工单编号和限制条件交给 OpenSkydive。遇到同名记录，Agent 可以通过浮窗请你确认。

| 跨应用完成三轮选词 | 调整参数，实时查看图案变化 |
| --- | --- |
| ![LiveWord 三轮选词和完成回执](docs/media/visual-practice.gif) | ![本地视觉模型选择九片花瓣、青瓷配色和光带](docs/media/orbit.gif) |
| [13 秒实测回放](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4) | [22 秒 Orbit Lab 录屏](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4) |

通过 CLI 或 MCP 接入时，已有的 Agent 管理对话和技能，OpenSkydive 在本机记录和复用已验证的导航操作。你可以在[悬浮窗](docs/window-states.md)里查看进度，随时暂停或接管。想直接在一个 Mac 应用里聊天、切换会话和复用技能，可以用 [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop)。[了解实时语音协作](docs/realtime.md#实时协作)

## 快速开始

需要 Apple Silicon Mac、macOS 14 或更新版本、Xcode 命令行工具、Node.js 22.19+ 和 npm。

**1. 从源码安装 CLI**

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm install -g "./$(npm pack --ignore-scripts --silent)"
```

**2. 在要使用的项目根目录接入 Agent**

```sh
openskydive install --codex
openskydive doctor
```

使用其他 Agent 时，把 `--codex` 换成 `--claude`、`--opencode` 或 `--dsh`。安装会写入当前项目的 MCP 配置和[调用说明](skills/openskydive/SKILL.md)，首次只下载 Qwen3-VL 4B 和运行时，需数 GB 空间。可先加 `--dry-run` 预览。[查看各宿主的启动方式](docs/cli.md#主-agent-接入)

**3. 试着标出搜索框**

运行 `openskydive settings` 检查屏幕录制和辅助功能权限。重新打开项目会话，准备一个带搜索框的网页，发送下面这句话。

> 用 OpenSkydive 在本机找到当前网页的搜索框，用箭头指出位置，不要点击或输入。如果有多个搜索框，先问我。

## 模型与隐私

- `openskydive config` 打开推荐模型和在线 API 配置。`openskydive store` 浏览 Ollama 的本地视觉版本。[查看模型市场演示](docs/demos.md#模型市场) · [编辑推荐清单](docs/cli.md#编辑本地推荐清单)
- CLI 和 MCP 默认把任务摘要写到 `~/.openskydive/logs/`。文字可能含私人信息。启动进程前可设 `OPENSKYDIVE_NO_LOG=1` 关闭新日志。
- 本机模式在 Mac 上分析画面。逐步协作模式经你同意后，可把主屏控件和识别出的文字交给主 Agent。开始前请收起敏感窗口，遇到登录、付款、发送或删除时请接管。

[架构](docs/agent-architecture.md) · [DSH 兼容插件](docs/compat.md) · [旧版个人助手](docs/personal.md) · [第三方声明](NOTICE.md) · [GPL v3](LICENSE)
