# OpenSkydive plugins · 宿主插件

**Apple Silicon · macOS 14+** · [Release & SHA256SUMS](https://github.com/aninstein/openskydive/releases/tag/v1.4.1) · [中文](../README.md) · [English](../README.en.md)

## 复用本机 CLI · Local plugin

已安装 CLI 时，在当前仓库根目录或完整的本机插件市场目录运行以下命令。每个宿主只启用一个入口。安装后在新会话选择 OpenSkydive 并说「检查权限和当前模型，不读屏」。本机插件随 CLI 更新，无需单独的推理器、模型权重或密钥。

With the CLI installed, run these commands from this checkout or the extracted local marketplace. Keep the marketplace directory in place. Open a fresh session and ask OpenSkydive to check permissions and the selected model.

```sh
codex plugin marketplace add "$PWD"
codex plugin add openskydive@openskydive-local
codex plugin list -m openskydive-local
```

运行 `npm run plugin:pack` 生成本机插件市场压缩包和单插件 ZIP，位于 `dist/plugins/`。Codex 使用解压后含有 `.agents/plugins/marketplace.json` 的目录。插件复用当前项目的 CLI 记忆范围。请勿同时配置同名的项目级 MCP。使用 `openskydive config` 在本机填写可选的在线服务凭据。

## 独立发行包 · Standalone distribution

独立插件包已包含原生执行器，无需安装全局 CLI 或 Xcode。下载包采用临时签名，尚未通过 Apple 公证。请先按发行页 SHA256SUMS 核对文件。如果系统阻止启动，请保留安全设置并检查来源。

Choose one integration per host. The packages include the native executor. No global CLI or Xcode is required. These builds are ad hoc signed without Apple notarization. Check the SHA256SUMS file before installation. If macOS blocks a binary, keep security controls enabled and verify the source.

## Codex · Claude Code · TRAE CLI

下载[插件包](https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-plugins-1.4.1.tar.gz)及校验清单。在下载目录运行以下命令，把本地插件目录保留在用户目录下。三个宿主均可使用包内的 Node.js、MCP 服务和技能，不会自动下载视觉模型。

Download the [plugin pack](https://github.com/aninstein/openskydive/releases/download/v1.4.1/openskydive-plugins-1.4.1.tar.gz) and checksum list. From the download directory, verify and extract the pack. Keep the extracted directory in place for local marketplaces. It includes Node.js, the MCP server and skill. Model downloads are optional.

```sh
grep '  openskydive-plugins-1.4.1.tar.gz$' SHA256SUMS | shasum -a 256 -c - &&
mkdir -p "$HOME/.openskydive/plugins/1.4.1" &&
tar -xzf openskydive-plugins-1.4.1.tar.gz -C "$HOME/.openskydive/plugins/1.4.1"
```

### Codex

```sh
codex plugin marketplace add "$HOME/.openskydive/plugins/1.4.1/openskydive-plugins"
codex plugin add openskydive@openskydive-market
codex mcp list
```

### Claude Code

```sh
claude plugin marketplace add "$HOME/.openskydive/plugins/1.4.1/openskydive-plugins"
claude plugin install openskydive@openskydive-market
claude mcp list
```

### TRAE CLI

```sh
traecli plugin install --type local "$HOME/.openskydive/plugins/1.4.1/openskydive-plugins/plugins/openskydive" --yes
traecli plugin validate openskydive
traecli mcp list
```

TRAE IDE 可在受信任项目中使用 `openskydive install --trae --no-model`，写入 `.trae/mcp.json` 和 `.trae/skills/openskydive/SKILL.md`。需先安装 CLI，在 IDE 中确认项目 MCP。

For TRAE IDE, install the CLI and run `openskydive install --trae --no-model` in a trusted project. Approve the project MCP server in the IDE. This writes `.trae/mcp.json` and the project skill.

## DeepSeek Harness (DSH)

下载 [DSH 插件](https://github.com/aninstein/openskydive/releases/download/v1.4.1/dsh-openskydive-1.4.1.tgz)，将 `sdk` 换成你的配置名。保留文件供包管理器重新安装。重启对应的 DSH，输入 `/sky` 打开内嵌面板。[DSH 说明](guide.md)

Download the [DSH bundle](https://github.com/aninstein/openskydive/releases/download/v1.4.1/dsh-openskydive-1.4.1.tgz). Use the name of your existing profile in place of `sdk`. Keep the tarball for reinstalls. Restart that profile and enter `/sky` for the embedded panel. DSH resolves the JavaScript dependencies during installation.

```sh
dsh plugin --profile sdk add "$PWD/dsh-openskydive-1.4.1.tgz"
dsh plugin --profile sdk list
```

## Verify · 验证

重启宿主，先让它“用 OpenSkydive 检查权限和模型状态，不操作屏幕”。根据需要授权屏幕录制与辅助功能。需要本地视觉时，可以用插件内的命令打开配置窗口。

Restart the host and ask it to “Check access and model status with OpenSkydive without interacting with the screen.” Grant Screen Recording and Accessibility as needed. To configure optional local vision for the MCP plugins, open the bundled settings window.

```sh
"$HOME/.openskydive/plugins/1.4.1/openskydive-plugins/plugins/openskydive/openskydive" config
```

[Codex plugins](https://developers.openai.com/plugins/build/plugins) · [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference) · [TRAE project MCP](https://docs.trae.cn/ide_add-mcp-servers) · [DSH bundles](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md)
