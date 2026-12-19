# OpenSkydive 演示

[English](demos.en.md)

[返回首页](../README.md) · [PianoEcho](#pianoecho) · [LiveClick](#liveclick-鼠标挑战) · [浏览器操作](#浏览器操作) · [视觉模型](#视觉模型) · [模型市场](#模型市场) · [失败与重试](#失败与重试) · [离线评测](#离线评测)

每段动图都来自对应视频。Erupt 使用分窗口系统录屏，保留演示服务的本机地址。早期录屏中的任务面板与当前版本有差异。

[常用软件练习与核验说明](benchmarks.md#录屏与核验) · [悬浮窗图表](window-states.md#在悬浮窗看结果)

## PianoEcho

听题时，AI 每听到一个音就点击对应琴键。此时琴键只记位置和时间，不发声。**01:25 开始是 AI 重奏**，游戏按刚才的点击记录发声。

[全屏原声录屏 · 02:13](media/pianoecho.mp4) · [单听重奏](media/pianoecho-replay.m4a) · [结算截图](media/pianoecho-result.png) · [本局记录](media/pianoecho-run.json)

Qwen3-VL 读取规则，选择音高匹配策略并识别键盘范围。控制器实时分析系统音频，用 macOS 原生鼠标落键。第 9 题（困难）32 个音全对。游戏比较两段音频的频谱，原始相似度 73.6%，校正 120 毫秒整体反应延迟后得 **99.3 / 100**。按难度加权后为 171.2 / 172.4。

## Erupt 长任务

[查看完整长任务](media/erupt.mp4) · [查看评测环境](../examples/EruptLab/README.md)

[容器重启后重新登录并核对数据字典](media/erupt-recheck.mp4)

![在 Erupt 原生数据字典中新增并保存记录](media/erupt.gif)

## LiveClick 鼠标挑战

[播放 15 题完整实录 · 01:17](media/liveclick.mp4) · [结算截图](media/liveclick-result.png) · [手势明细](media/liveclick-gestures.png) · [运行和计分规则](../examples/LiveClick/README.md)

本局 819 / 820 分，得分率 99.9%。8 道点击题覆盖 40 个目标，120 次有效点击，零误点，首次命中耗时中位数为 199 毫秒。

| 录屏位置 | 操作 | 结果 |
| --- | --- | --- |
| 00:07 | 绕过 S 形弯道，将西瓜拖到终点 | 70 / 70 分 |
| 00:10 | 长按圆环 1 秒 | 实际 1.000 秒 |
| 00:32、01:00 | 沿单弯轨道拖到终点 | 两次均到达 100% |
| 00:47 | 在直线滑轨 44% 的虚线处松手 | 停在 44.1%，69 / 70 分 |
| 00:56、01:03 | 分别长按 2 秒和 2.5 秒 | 实际 2.002 秒和 2.507 秒 |

本机 Qwen3-VL 4B 选择点击策略和手势时长参数。专用视觉控制器通过练习截图、文字识别和图案匹配定位目标，从画面提取轨道与虚线，经 macOS 鼠标事件执行。没有读取网页内部答案。录屏保留了同一局的完整过程，分数仅描述本次评测，控制器未随应用发布。

## 浏览器操作

**[用两条指令分别查找 SwiftUI 和 Python 文档 · 32 秒](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser.mp4)**

![箭头标出输入框，搜索后打开 SwiftUI 文档](media/browser.gif)

第一轮开启教学，第二轮直接执行。每轮只通过打包版的 `ask` 入口提交一次请求。执行器读取 Chrome 的辅助功能控件，在建议列表展开后重新定位搜索按钮，最后核对目标页。这里验证的是本机网页操作，未经过 Codex 或 Claude Code。

[看文字提示、虚拟指针和箭头标注](https://github.com/aninstein/openskydive-desktop#在页面上指出下一步) · [下载 27 秒桌面指引录屏](https://github.com/aninstein/openskydive-desktop/raw/refs/heads/main/docs/media/guide.mp4)

## 视觉模型

**[跨窗口完成三轮选词 · 13 秒](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/visual-practice.mp4)**

![LiveWord 每轮更新目标词和按钮，右侧显示任务进度](media/visual-practice.gif)

从 DSH Web 面板提交任务后，本机 Qwen3-VL 4B 切到 LiveWord 测试窗口，依次选择 SNOW、MOON 和 STAR，直到窗口显示 `Round complete`。视频由定时截取的练习窗口与进度浮窗并排回放。

**[让模型操作 Orbit Lab · 22 秒](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/openskydive.mp4)**

![选择花瓣数量、颜色与效果后实时重绘](media/orbit.gif)

Qwen3-VL 依次选择「9 瓣」「青瓷」「光带」。每次点击都会改变 [Orbit Lab](../examples/OrbitLab) 的参数，JavaScriptCore 随即重绘图案。这个练习的点击范围限制在示例窗口内。

## 模型市场

**[从 CLI 打开原生窗口 · 19 秒](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/catalog-tour.mp4)**

![刷新推荐列表，在 Ollama 商店搜索 qwen3，再进入独立的设置页面](media/catalog-tour.gif)

运行 `openskydive config` 可以查看已安装的模型，手动刷新推荐清单，或从文件名菜单复制本地路径。`openskydive store` 直接打开视觉模型商店。截图中的 2B 是演示电脑此前安装的模型。[查看配置与离线规则](cli.md#推荐模型与-ollama-商店)

## 失败与重试

**[搜索建议挡住了按钮，接下来怎么办 · 70 秒](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/browser-retries.mp4)**

![搜索建议展开后按钮移位，改用回车提交](media/browser-retries.gif)

这段早期测试由多个独立任务组成。建议列表改变了按钮位置，原来的点击中断。随后单独下达回车指令才进入结果页。视频也保留了点击后重复尝试和语音权限不足的情况。

## 离线评测

**[连续对话、打断与两种页面布局 · 68 秒，有旁白](https://github.com/aninstein/openskydive/raw/refs/heads/main/docs/media/offline-review.mp4)**

![在图书搜索和快递查询两种测试布局中定位输入框与按钮](media/offline-review.gif)

这里使用语音识别事件回放和模拟控件树，展示本机模型如何根据不同布局定位目标。真人麦克风打断和真实网页点击需要另外测试。[了解评测条件](realtime.md)
