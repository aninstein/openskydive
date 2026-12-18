<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/dark.svg">
  <img src="brand/light.svg" alt="OpenSkydive" width="80" height="80">
</picture>

# OpenSkydive

**面向 macOS 的开源个人助理，提供 ChatGPT Skydive 风格的实时桌面操作与代码交互。** 用文字或普通话交代任务，在看板上查看每一步，再把有效的做法保存为自己的技能。应用可独立运行，无需预装 DSH。

[CLI 与 MCP](docs/cli.md) · [Desktop](https://github.com/aninstein/openskydive-desktop) · [安装](#安装) · [使用指南](docs/personal.md) · [兼容插件](docs/compat.md) · [22 秒实时代码演示](docs/media/openskydive.mp4) · [English](docs/README.en.md)

![OpenSkydive 的任务看板。两次本机只读检查已完成。](docs/media/openskydive-tasks.png)

## 第一次使用

1. 打开 **环境 → 本机只读检查**，选择「磁盘占用」并确认。这个例子无需云账号、SSH、屏幕录制或辅助功能权限。
2. 在 **任务看板 → 已完成** 点开磁盘巡检。检查执行时间、环境、引擎、每一步的状态和输出。失败或没有确认结果的任务会留在「待处理」。
3. 点 **沉淀技能**，或在对话里说「把这部分沉淀成 skills」。检查脱敏后的草稿，确认保存。
4. 在 **Harness → 技能** 找到以 self-evolving-disk- 开头的技能，点「在对话中用」。选择环境，输入「再检查一下」，确认这次的目标。

![技能页显示个人沉淀的磁盘巡检和市场技能](docs/media/openskydive-skills.png)

上面两张图由新版 SwiftUI 视图离屏渲染，使用独立测试目录中的实际本机巡检结果。图中没有个人账号数据。

## 安装

适用于 Apple Silicon Mac，最低系统目标为 macOS 14。完整版包含 Qwen3-VL 4B Instruct、Ollama、Node.js、Ansible 和独立 DSH Web 运行时。首次启动会在本机校验、导入并试运行模型。轻量版省去模型权重，可在「模型」下载或配置在线 API。两种安装包均由源码生成。

构建需要 Xcode Command Line Tools、Node.js 24、npm 和 [uv](https://docs.astral.sh/uv/)。第一次构建需要网络，建议预留至少 20 GB 空间。应用使用本机临时签名，未经 Apple 公证。

~~~sh
git clone https://github.com/aninstein/openskydive.git
cd openskydive
npm ci
npm run build:personal -- --both
open bin/OpenSkydive.app
~~~

只构建轻量包可用 npm run build:lite。构建结果位于 bin/OpenSkydive-arm64.zip 和 bin/OpenSkydive-arm64-lite.zip。将应用放在固定位置再授权。升级前请退出旧版并备份本机数据。首次启动会复制旧记录，密码和 API Key 需重新绑定。详见[迁移和隐私说明](docs/personal.md#数据保存在什么地方)。

## 工作方式

[实时桌面执行与实测](docs/realtime.md) · 本机视觉任务采用持续取景，用户可以同时操作鼠标、手动暂停或用语音纠正目标。常用应用启动与明确的唯一按钮指令可以跳过模型推理。

| 入口 | 可以做什么 |
| --- | --- |
| 对话 | 按 Control + Option + 空格唤起，直接发送文字或点麦克风连续说话。明确桌面指令自动执行。说「停一下」打断，说「结束通话」挂断 |
| 实时协作 | 在「对话」输入框的「＋」菜单启动，持续看屏和听写。说「打开计算器，然后标出加号按钮」，随时插话改目标。浮窗可开启看屏回答朗读。说「结束协作」或点红色方块退出 |
| 任务看板 | 按待执行、执行中、待处理、已完成查看。按链路 ID 搜索，打开卡片核对回执或重试。运行浮窗提供调节、麦克风和运行，启动后可暂停或停止任务 |
| 记忆与经验 | 按个人或项目、有效期和使用范围检索。默认仅本机，明确允许后才可用于在线回答 |
| 技能 | 安装内置市场、GitHub、HTTPS、本地文件和压缩包里的 SKILL.md。受信来源可自动更新，风险变更和合并冲突留待审核。外部技能保留原名，自动生效后增加 self-evolving 标记 |
| 插件 | 内置独立 DSH Web 兼容工作区。可从市场、npm、GitHub 或本地 TGZ 安装。运行第三方代码前务必核对来源 |
| 环境 | 本机 Mac、远端 Linux 只读巡检、阿里云与火山引擎 E2B 沙箱。[开通、配置和回收指南](docs/personal.md#环境与凭据) |
| 密钥与账号 | macOS 钥匙串保存服务密钥和可选密码。网站按账号独立登录。手动选中的正文可带回对话草稿，由你检查再发送 |
| 模型 | 七个本地模型条目，支持单独选择对话和视觉模型。在线可配置 DeepSeek、GLM、Gemini、Grok 和 OpenAI 兼容服务 |

## 实时代码演示

[![Qwen3-VL 选择花瓣、配色和光带，JavaScript 实时重绘](docs/media/orbit.gif)](docs/media/openskydive.mp4)

[原速本机录屏](docs/media/openskydive.mp4)录制于早期的 OpenSkydive 任务面板。模型逐步选中「9 瓣」「青瓷」「光带」，[Orbit Lab](examples/OrbitLab) 用 JavaScriptCore 实时计算图案。视频保留原版界面。常规桌面操作会移动系统鼠标，演示只接受练习窗口内的点击。项目独立开发，与 OpenAI 无隶属关系，未做功能等价或速度对标认证。

## 验证范围

- 通过空白数据目录的安装包自测、真实 4B 模型推理、随机三轮视觉练习、本机 Ansible 检查、任务链路和技能沉淀。
- 兼容运行时固定为 DSH 0.3.0-rc.3。用 dsh-openskydive 包验证安装、本机 Web 认证、卸载和回退。原生会话不会自动获得第三方插件的全部命令。前端注入、平台服务与原生依赖需逐插件测试。
- SSH 密码辅助程序、失效票据和两家云沙箱的异常回收有测试覆盖。真实企业 Kerberos、远端主机、云端计费实例和第三方网站登录需要自备账号验证。应用不会自行购买服务。远端 Linux 限于内置只读操作。
- 目前支持按说明复用技能。自动更新使用格式校验、风险规则和保守的逐行合并，不能证明外部技能安全。运行第三方插件的进程仍有普通本机用户权限。

~~~sh
npm run build                       # 构建兼容面板和 bin/compat/OpenSkydive.app
npm test                            # 队列、记忆、更新、迁移和权限边界
npm run test:app                    # 先构建完整版，测试临时 HOME 下的启动和巡检
npm run test:vision                 # 开发环境先运行 npm run setup:local
npm run pack:compat                 # 保留旧标识的可选 DSH 插件
bin/OpenSkydive.app/Contents/Helpers/node scripts/test-compat.mjs
~~~

[产品方案与后续验收目标](docs/plan.md) · [兼容插件与老版手册](docs/compat.md) · [来源及第三方声明](NOTICE.md) · [技术对比](docs/comparison.md) · [GPL v3](LICENSE)
