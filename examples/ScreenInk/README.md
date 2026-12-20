# ScreenInk · 桌面透明画板

macOS 15+ 的独立交互原型。覆盖启动时鼠标所在的显示器，使用非激活式透明 NSPanel 和随包提供的本地绘图页面。不会读取屏幕、上传内容或修改底层文档。退出时结束本次画板，手动修改不会保存。

从仓库根目录运行

```sh
./examples/ScreenInk/build.sh
open bin/ScreenInk.app
```

- 点圆形、圆角矩形、正方形或 T，再点屏幕放置。输入文字后回车，双击可改字，按住拖动。
- 点箭头，依次选起点和终点。拖动任意一端时，箭头跟随。画笔支持自由手绘。
- 点图表选类型，再点屏幕放置。双击图表输入 2 到 8 组数据，例如 `周一:12, 周二:25, 周三:18`。甘特图使用 `任务:时长:开始偏移`，数值范围 0 到 9999。递增子序列只读取各项的数值。
- 选中对象后，色点切换笔色，百分比切换 0%、10%、15%、20% 底色。未选择时修改下一项的默认值。月亮切换适合深浅背景的笔色。左侧手柄上下移动工具条。
- 删除键删除选中项。未选中时垃圾桶清空本次画板，⌘Z 撤销。回放按钮重新播放动画，拖动组件可中断自动移动。
- 点“穿透”隐藏工具条并把鼠标交还底层应用。Esc 依次取消工具或选择、进入穿透。点菜单栏的画笔图标或重新打开 App 可恢复编辑，工具条右端 × 退出。

## 让 AI 给出可编辑的初稿

让模型按下面格式返回 JSON，保存成 UTF-8 的 `.skyboard` 文件。原型支持打开本地场景文件，尚未注册为 OpenSkydive 的模型工具。无需给模型执行脚本的能力。

```json
{
  "items": [
    {"id":"a","type":"circle","x":0.3,"y":0.4,"label":"输入","tone":0,"alpha":10},
    {"id":"b","type":"rect","x":0.6,"y":0.4,"label":"处理中","tone":1,"alpha":15,
     "frames":[{"ms":1000,"y":0.58},{"ms":2300,"label":"完成","y":0.4}]}
  ],
  "edges":[["a","b"]]
}
```

```sh
open -a "$PWD/bin/ScreenInk.app" "$PWD/examples/ScreenInk/flow.skyboard"
open -ga "$PWD/bin/ScreenInk.app" "$PWD/examples/ScreenInk/charts.skyboard"
open -ga "$PWD/bin/ScreenInk.app" "$PWD/examples/ScreenInk/lis.skyboard"
```

每行可单独运行。默认追加，可撤销。文件上限 64 KiB，最多 80 项。顶层 `pass:true` 直接穿透，`dark:true` 使用亮色字，`replace:true` 替换现有图形。屏幕左上角为原点，x、y 是中心点相对全屏的 0 到 1 坐标，w、h 为可选的 macOS 点数。tone 为 0 到 5，alpha 只控制底色。frames 按毫秒升序排列，每项可修改 x、y、label。edges 引用同一文件内的 id。

支持 circle、rect、square、text、underline、ringmark，以及 line、bar、pie、ring、radar、gantt、timeline、lis。图表可传 data 数组和 labels 字符串数组，甘特图另传 starts 数组。示例坐标面向横屏。LIS 示例的下划线按演示文档预设位置移动，尚未跟踪真实编辑器的滚动和行号。示例不含自动配音。
