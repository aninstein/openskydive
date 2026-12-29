# OpenSkydive

在 Mac 上复用已安装的 OpenSkydive CLI、原生浮窗和项目记忆。插件无需另外下载模型、安装编译器或保存 API Key。运行 `openskydive models list`，确认输出包含 `host.maxCheckpoints` 且值为 8。使用 macOS 14+ 和 Node.js 22.19+。

| 示例请求 | 使用的工具 |
| --- | --- |
| 检查权限和当前模型，不读屏。 | `openskydive` 的 status、models |
| 在右屏标出导出按钮，先别点。 | `openskydive` 的 start、observe、act、stop |
| 在画板上画出订单核对流程。 | `openskydive_board` |
| 记住这个项目先核对日期，再检查订单号。 | `openskydive` 的 memory |
| 看看有哪些等待中的任务。 | `openskydive_task` |

## 安装到 Codex

在包含 `.agents/plugins/marketplace.json` 的仓库或解压目录执行以下命令，并保留该目录。

```sh
codex plugin marketplace add "$PWD"
codex plugin add openskydive@openskydive-local
codex plugin list -m openskydive-local
```

在新会话选择 OpenSkydive。每个宿主只启用一个 OpenSkydive 入口，避免与项目级 MCP 配置或旧版独立插件重复。移除时运行 `codex plugin remove openskydive@openskydive-local` 和 `codex plugin marketplace remove openskydive-local`，CLI 和记忆会保留。

## 数据和权限

插件在宿主工作目录运行 `openskydive mcp --require-source-agent`，优先从 `~/.local/bin` 找到 CLI。项目记忆按真实工作目录隔离，也能按应用 bundle ID 限定。记忆存在 `~/.openskydive/memory`，读取结果会返回当前宿主。

从当前 Codex 或 Claude Code 会话发起复杂任务。宿主可用 `hostPlan` 声明 1–8 个有先后顺序的步骤，按新出现的控件文字逐步验收。允许使用项目记忆时加 `recallNotes: true`。宿主自己的用量规则仍适用。没有 Live 时，独立浮窗可以打开常用应用，复杂任务可复制到宿主对话。需要 Live 时用 `openskydive config` 选择协议、地址和模型 ID，在本机填写密钥。启用在线任务可能发送截图、控件、文字和相关记忆。只在允许共享的范围内使用。系统权限与工具授权仍然有效。
