<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/dark.svg">
  <img src="brand/light.svg" alt="OpenSkydive" width="80" height="80">
</picture>

# OpenSkydive

让 Codex、Claude Code、OpenCode 和 DSH 通过 CLI 或 MCP 观察和操作 Mac。主 Agent 读取项目技能、规划任务、核对结果。OpenSkydive 在本机识别屏幕、标出目标、执行操作，并通过浮窗让你随时暂停或接管。

[安装](#安装) · [接入主 Agent](docs/cli.md) · [模型市场录屏](docs/media/catalog-tour.mp4) · [English](docs/README.en.md)

| 想做什么 | 打开哪个应用 |
| --- | --- |
| 给现有 Agent 增加桌面工具，管理本机视觉模型和系统权限 | **OpenSkydive**，运行 `openskydive config` |
| 在独立窗口里持续对话，切换会话、管理记忆和技能 | [**OpenSkydive Desktop**](https://github.com/aninstein/openskydive-desktop) |

[![OpenSkydive 实录，刷新推荐模型、查找本地视觉版本、打开设置](docs/media/catalog-tour.gif)](docs/media/catalog-tour.mp4)

## 安装

使用 Apple Silicon Mac、macOS 14 或更新版本、Xcode 命令行工具、Node.js 22.19+ 和 npm。以下命令从源码打包并安装到本机。

```sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build
npm pack --ignore-scripts
npm install -g ./openskydive-1.0.1.tgz
openskydive install
openskydive config
```

首次执行 `openskydive install` 只准备运行时和 Qwen3-VL 4B，需联网下载数 GB 文件。已有模型会保留。按需授予屏幕录制和辅助功能权限。窗口运行期间可以从另一个终端打开以下页面。

| 命令 | 用途 |
| --- | --- |
| `openskydive config` | 本机模型、下载校验、在线 API |
| `openskydive store` | 直接进入 Ollama 商店 |
| `openskydive settings` | 浮窗、屏幕边缘跑马灯、权限与本机数据 |
| `openskydive float` | 显示操作浮窗 |
| `openskydive doctor` | 检查本机运行状态 |

## 接入主 Agent

在要使用工具的项目目录执行安装命令。以下以 Codex 为例，其他宿主可将 `--codex` 换成 `--claude`、`--opencode` 或 `--dsh`。

```sh
openskydive install --codex --dry-run
openskydive install --codex
```

在已信任的项目里重新打开会话，试着交代一个可核对的任务。

> 按项目的订单复核技能检查当前页面。只标出与工单编号一致的订单详情入口，不要点击。如果有多个候选，先问我。

本机模式在 Mac 上分析画面。逐步协作模式经你同意后可将主屏控件和 OCR 文字交给主 Agent。开始前请收起敏感内容。发送、删除、付款和登录等操作请自行接管。[查看调用参数、权限与接管流程](docs/cli.md)

## 模型与设置

**推荐模型** 按 [GitHub 清单](src/model-catalog.json) 排序。点「刷新推荐列表」更新本地文件，点文件名可复制路径或在 Finder 中定位。刷新失败时继续使用现有清单。标有「下载权重」的七款模型支持下载与校验，驱动桌面还需要对应的推理适配器。

![本机模型按已安装和可安装分组，示例电脑另装了 Qwen3-VL 2B](docs/media/models.png)

**Ollama 商店** 从 [Ollama 本地视觉目录](https://ollama.com/search?c=local&c=vision) 获取可选版本。搜索名称、选择标签、确认大小后再点「安装」。两个目录都可离线浏览，刷新清单不会下载模型。

| 选择视觉模型 | 管理桌面显示与权限 |
| --- | --- |
| ![Ollama 商店](docs/media/ollama.png) | ![设置](docs/media/settings.png) |

截图中的 2B 为这台电脑此前安装的模型。已安装列表按本机文件生成。[编辑清单与查看基准](docs/cli.md#推荐模型与-ollama-商店)

## 桌面操作实录

[![Qwen3-VL 选择花瓣、配色和光带，JavaScript 实时重绘](docs/media/orbit.gif)](docs/media/openskydive.mp4)

[早期面板的原速录屏](docs/media/openskydive.mp4)中，模型在 [Orbit Lab](examples/OrbitLab) 依次选中「9 瓣」「青瓷」「光带」。练习仅接受窗口内点击，常规桌面操作会移动系统鼠标。

## 开发与文档

运行 `npm test` 检查模型清单、会话、工具、队列和权限边界。`npm run build` 生成 `bin/compat/OpenSkydive.app`。独立对话应用请从 [OpenSkydive Desktop](https://github.com/aninstein/openskydive-desktop) 构建。旧版个人助手和 DSH 兼容模式保留各自的说明。

[架构](docs/agent-architecture.md) · [旧版个人助手](docs/personal.md) · [DSH 兼容插件](docs/compat.md) · [使用手册](docs/guide.md) · [实时演示](docs/realtime.md) · [技术对比](docs/comparison.md) · [产品方案](docs/plan.md) · [第三方声明](NOTICE.md) · [GPL v3](LICENSE)
