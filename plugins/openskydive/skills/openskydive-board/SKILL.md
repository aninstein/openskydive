---
name: openskydive-board
description: 用户要求在 Mac 屏幕上用透明画板、箭头、标注或动画讲解流程和代码时使用 OpenSkydive。
---

调用 MCP 工具 `openskydive_board`，不填 sourceAgent。用 status 查询现有画板。用 open 打开可编辑的透明画板，show 会替换现有场景，留意用户未保存的标注。

宿主可直接组织内容。示例为 `{"command":"show","items":[{"id":"a","type":"text","label":"选择日期","x":0.3,"y":0.5},{"id":"b","type":"text","label":"核对订单","x":0.7,"y":0.5}],"edges":[["a","b"]]}`。中心坐标从左上角按比例计算，宽高用点。讲解时说明每步判断，检查工具回执。

仅在允许在线分享后使用 explain 和中文 goal。讲解当前代码会读取编辑器选区或可见文字。单独确认朗读和整屏保存需求，save 会包含其他窗口。用户要求结束时用 close。
