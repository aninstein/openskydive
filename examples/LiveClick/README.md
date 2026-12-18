# LiveClick

A browser-based mouse control test for real-time multimodal models. Open `index.html` directly or serve this folder locally.

```sh
python3 -m http.server 4179 --bind 127.0.0.1
```

[English](http://127.0.0.1:4179/?lang=en) · [中文](http://127.0.0.1:4179/?lang=zh)

## Running a test

Start the test and follow the prompt in the center. Click matching objects up to three times each. Targets stay in place until their scheduled expiry. Three dots show progress. Amber dots indicate the 500 ms wait before another hit on the same target. For doll prompts, match the clothing color across both designs. The Chinese characters remain in both versions. A round lasts 60 seconds and includes 10 prompts. Each prompt lasts six seconds and presents five targets with scheduled lifetimes of 6, 5, 4, 3 and 2 seconds.

| Scheduled time | Standard | Doll and color |
|---|---:|---:|
| 2–3 seconds | 3 | 4 |
| 4–5 seconds | 2 | 3 |
| 6 seconds | 1 | 2 |

There are seven standard prompts and three color prompts. Each hit earns the same points on the same target. Seven prompts show an example. Three use text alone, one each for an animal or fruit, a letter or Chinese character, and a doll color. Each valid hit on a text-only prompt adds one point to the table value, including repeats. The maximum score is 420 for 150 hits on 50 targets. Hits on the wrong object and clicks on empty space count as misses, with no point deduction. Accuracy is hits divided by hits plus misses. Allow 500 ms between hits on one target and 100 ms when switching targets. Rejected attempts do not restart the timer. Test history retains the last 20 results in this browser under `liveclick.history.v2`, including early stops. The previous one-hit result remains readable. Opening via a file path and opening via HTTP may use different storage.

## Reading the measurements

- Target coverage counts distinct targets hit at least once divided by targets shown, including those still on screen at an early stop. Compare prompts with examples to text-only prompts, simple to dual conditions, and short to long appearances. Since individual targets vary, use multiple runs to interpret differences.
- First-hit time is the median elapsed time from display to the first successful click on each hit target. Read alongside coverage. The timing includes the entire perception and input loop.
- Click accuracy counts successful hits, including repeats, divided by successful hits plus wrong-object and empty-space clicks. Too-early and over-limit repeats are counted separately.
- Three-hit completion counts targets hit three times divided by targets hit at least once. Repeat timing uses the median gap between successive valid hits on the same target. Late first hits can leave too little time to finish three clicks. Missing samples appear as a dash.

Run `node --test measurement.test.mjs` to check scoring boundaries, history and metrics.

For a visual mouse test, give the model screenshots and pointer controls only. The page exposes accessible button labels, so a DOM-based script can pass without recognizing the images. Keep the viewport and zoom consistent across runs. Prompts, positions and timings vary between runs.

## 中文说明

双击 index.html 即可离线使用，右上角可以切换中文。每轮 60 秒共 10 题，每题 6 秒。按中央提示点击周围的目标。玩偶题按衣服颜色判断。每题 5 个目标，每个在原位保留至到期，最多得分三次，每次同分。原定停留 2～3 秒得 3 分，4～5 秒得 2 分，6 秒得 1 分，玩偶题每次额外加 1 分。每轮 7 道带示例题和 3 道纯文字题。纯文字题包括动物或水果、字母或汉字、指定衣服颜色的玩偶各一题。每次有效命中额外加 1 分，可与玩偶题加分叠加。满分 420 分。同一目标间隔至少 500 毫秒，切换目标至少 100 毫秒。点错或点空影响准确率，不扣分。停止或结束后积分清零，浏览器保存最近 20 轮。

历史记录按实际出现的目标计算覆盖率，按至少命中过一次的目标计算三次命中完成率。首次命中耗时和复点间隔均取中位数。展开评测说明可比较带示例与纯文字、单条件与双条件、短时与长时目标，查看过早和超限点击次数。

## Artwork

Six dolls in two outfits each, eight animals, eight fruits, 52 felt letters and 86 distinct Chinese characters. The [character gallery](poems.html) shows all 96 characters in the bodies of 《静夜思》《登高》《登鹳雀楼》. The separate list in [common-300.txt](common-300.txt) is for reference only. Chinese glyphs are rendered from Noto Sans SC under the [SIL Open Font License](assets/Noto-OFL.txt). The order of first appearance in poems.js matches the cells of assets/hanzi.webp.
