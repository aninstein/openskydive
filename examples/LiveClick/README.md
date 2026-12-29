# LiveClick

A browser-based mouse control test for real-time multimodal models. Open `index.html` directly or serve this folder locally.

```sh
python3 -m http.server 4179 --bind 127.0.0.1
```

[English](http://127.0.0.1:4179/?lang=en) · [中文](http://127.0.0.1:4179/?lang=zh)

[Watch a 15-prompt run before list search was added](../../docs/media/liveclick.mp4) · [Scorecard](../../docs/media/liveclick-result.png) · [Drag and hold details](../../docs/media/liveclick-gestures.png)

## Test format

Each run has 15 prompts. Reserve three drags, two holds, one scroll search and one paged search. Draw eight more prompts independently (70% click, 15% drag, 15% hold), then shuffle all 15. The three reserved paths cover a straight line, a single bend and an S-curve. At least one uses an endpoint and one uses a dashed line. Every shape can use either release task.

Click prompts last 6 seconds, drags 3 seconds and holds 4 seconds. The timer uses the generated schedule. Expect about 80 seconds per run (63–87 seconds). The clock keeps running after a release. Targets, tracks and rings appear at random positions away from the controls.

## Scoring

The maximum is the sum of all 15 prompt maxima, including unplayed prompts after an early stop. The score rate is earned points divided by this sum. Compare score rates across several completed runs and review the underlying metrics. The weights are design choices, not empirical measures of model difficulty. Older ten-prompt results used different weights.

| Drag path | Endpoint | Dashed line |
|---|---:|---:|
| Straight | 50 | 70 |
| Single bend | 60 | 80 |
| S-curve | 70 | 90 |

Follow the track and release at or beyond 96% for endpoint credit. Precision prompts show only a dashed target line at a uniformly random integer from 20% through 80% of the path length. With absolute error e in percentage points, earn M − round(M × e / 10) for e ≤ 3, otherwise zero. M is the corresponding dashed-line maximum.

Hold inside the ring for 1, 1.5, 2 or 2.5 seconds for up to 32, 36, 40 or 44 points respectively. With absolute error e in milliseconds, earn M − round(M × e / 1000) for e ≤ 500, otherwise zero. Each gesture allows one attempt. Leaving the path or ring, cancellation or timeout scores zero. History records the goal, actual release, signed error and score.

## List search

Find the requested name and number and click its row. The window shows five rows. One selection ends the attempt. A wrong row or timeout scores zero. Page changes reset the list to its top.

| Search | Rows | Target position | Time | Points |
|---|---|---|---:|---:|
| Scroll | 20 | Rows 6–20 | 8 s | 100 |
| Page and scroll | 50 across 5 pages | Rows 6–10 on pages 2–5 | 14 s | 150 |

## Click scoring

Each prompt shows five matching targets with lifetimes of 6, 5, 4, 3 and 2 seconds. For dolls, match clothing color across both designs. Chinese characters remain in both languages. About 30% of click prompts use only text (rounded to the nearest prompt).

| Lifetime | Standard | Doll and color |
|---|---:|---:|
| 2–3 seconds | 4 | 5 |
| 4–5 seconds | 3 | 4 |
| 6 seconds | 2 | 3 |

Add one point per hit when there is no example. A standard prompt is worth 3 × (2 + 3 + 3 + 4 + 4) = 48. Each extra condition adds up to 15 points, for a maximum of 63 or 78. Each object stays in place and pays the same value up to three times. Dots show successful hits. Wait 500 ms before hitting the same object again and 100 ms when switching. Rejected attempts do not restart the timer. Misses affect accuracy only.

The last 20 results, including early stops, are kept in this browser under `liveclick.history.v2`. Older results remain readable. File and HTTP origins can have separate history.

## Reading the measurements

- Target coverage counts distinct targets hit at least once divided by targets shown, including those still on screen at an early stop. Compare prompts with examples to text-only prompts, simple to dual conditions, and short to long appearances. Since individual targets vary, use multiple runs to interpret differences.
- First-hit time is the median elapsed time from display to the first successful click on each hit target. Read alongside coverage. The timing includes the entire perception and input loop.
- Click accuracy counts successful hits, including repeats, divided by successful hits plus wrong-object and empty-space clicks. Too-early and over-limit repeats are counted separately.
- Three-hit completion counts targets hit three times divided by targets hit at least once. Repeat timing uses the median gap between successive valid hits on the same target. Late first hits can leave too little time to finish three clicks. Missing samples appear as a dash.

Run `node --test measurement.test.mjs` to check scoring boundaries, history and metrics.

For a visual mouse test, give the model screenshots and pointer controls only. The page exposes accessible button labels, so a DOM-based script can pass without recognizing the images. Keep the viewport and zoom consistent across runs. Prompts, positions and timings vary between runs.

## 中文说明

双击 index.html 可离线使用，右上角可切换中文。每轮 15 题，先安排 3 道滑轨、2 道长按、滚动查找和翻页查找各 1 道，另 8 题分别按点击 70%、滑轨 15%、长按 15% 独立抽取，最后整体洗牌。点击、滑轨、长按每题分别为 6、3、4 秒，平均每轮约 80 秒。每轮满分按全部 15 题加总，提前停止仍按整轮计算得分率。[加入查找题前的 15 题实录](../../docs/media/liveclick.mp4)中，评测专用视觉控制器配合本机模型拿到 819 / 820 分。[查看滑轨和长按的松手偏差](../../docs/media/liveclick-gestures.png)。

| 题型 | 满分 | 计算方式 |
|---|---:|---|
| 滚动查找 | 100 | 8 秒内滚动浏览 20 条数据，每次显示 5 行，目标随机出现在第 6～20 行 |
| 翻页查找 | 150 | 14 秒内点击页码并滚动查找。共 50 条，分 5 页，每页 10 条，每次显示 5 行，目标在第 2～5 页的第 6～10 行 |
| 点击 | 48 / 63 / 78 | 每题 5 个目标，停留 2～3、4～5、6 秒的每次命中分别得 4、3、2 分。按衣服颜色找玩偶、纯文字无示例各加 1 分，可叠加 |
| 终点滑轨 | 50 / 60 / 70 | 直线、单弯、S 形依次增加。沿轨道走完至少 96% 再松手 |
| 定点滑轨 | 70 / 80 / 90 | 每种轨道都可出定点题。按弧长在 20%～80% 均匀抽取整数，操作时仅画虚线。每偏差 1 个百分点扣本题满分的 10%，超过 3 个百分点得 0 分 |
| 长按 | 32 / 36 / 40 / 44 | 按住圆环 1、1.5、2、2.5 秒。每早或晚 0.1 秒扣本题满分的 10%，超过 0.5 秒得 0 分 |

查找题点击名称和编号都匹配的行。每次翻页回到页首。每题只能选择一次，点错或超时得 0 分。

点击题约三成为纯文字题。每个物品留在原位至到期，最多计分三次，每次同分。同一目标间隔至少 500 毫秒，切换目标至少 100 毫秒。点错或点空影响准确率，不扣分。滑轨和长按每题只有一次机会，按实际偏差计算扣分并四舍五入。中断、偏离轨道、离开圆环或超时未松手均不得分。

停止或结束后积分清零，本机保存最近 20 轮。历史记录显示每题得分与满分、查找题的目标和选择、滑轨和长按的目标值、松手值和有方向的偏差。点击题可比较带示例与纯文字、单条件与双条件、短时与长时目标的覆盖率和首次命中耗时。计分权重是设计值，建议结合多轮完整测试的得分率与分项指标解读。

## Artwork

Six dolls in two outfits each, eight animals, eight fruits, 52 felt letters and 86 distinct Chinese characters. The [character gallery](poems.html) shows all 96 characters in the bodies of 《静夜思》《登高》《登鹳雀楼》. The separate list in [common-300.txt](common-300.txt) is for reference only. Chinese glyphs are rendered from Noto Sans SC under the [SIL Open Font License](assets/Noto-OFL.txt). The order of first appearance in poems.js matches the cells of assets/hanzi.webp.
