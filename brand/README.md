# OpenSkydive 标志

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="dark.svg">
  <img src="light.svg" alt="OpenSkydive" width="180">
</picture>

三片独立的伞面和一个圆点构成完整标志。浅色背景使用 [light.svg](light.svg)，深色背景使用 [dark.svg](dark.svg)。[mono.svg](mono.svg) 为菜单栏模板，颜色由 macOS 控制。Finder 默认使用白底图标，运行中的 Dock 图标跟随系统外观。

[canopy.mjs](canopy.mjs) 定义轮廓、颜色和开伞时序。运行浮窗仅在任务执行期间播放，遵循「减少动态效果」。动画时长 3.8 秒，静态标志与动画首尾帧相同。

从项目根目录导出透明、带底色和动态 SVG。

~~~sh
node scripts/brand.mjs bin/brand-export
~~~

更改图形后，将输出目录中的 light.svg、dark.svg 和 mono.svg 同步到本目录，运行 npm test 检查图形一致性。构建脚本从同一份源文件生成 macOS 图标和浮窗动画。
