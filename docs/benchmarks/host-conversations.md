# 宿主新会话实测记录

macOS 桌面界面 · 手动路径验证 · [操作表](../host-window-routes.json) · [执行方案](../host-window-handoff.md)

本轮只验证新会话、长文本输入、点击发送和回复。通过电脑操作工具点击可见控件，并在已聚焦的编辑区使用键盘输入。坐标点击曾返回 noWindowsAvailable，后续使用界面控件定位点击。没有使用粘贴、直接写控件值、终端或宿主消息接口发送。未对系统级鼠标事件录制取证，也未运行 OpenSkydive 自身的自动交接。

| 宿主 | 新会话结果 | 发送前核对 | 工具结果 |
| --- | --- | --- | --- |
| DeepSeek Harness 0.3.0-rc.3 | OpenSkydive DSH-127A connection check | 英文 759 字符，131 单位，全文一致 | DSH-127A: unavailable |
| TRAE CN 3.4.38 | OpenSkydive TRAE-127B Tool Check | 英文 761 字符，131 单位，全文一致 | TRAE-127B: unavailable |
| Codex 桌面 26.1215.41732 | 电脑操作工具禁止控制当前 Codex 应用 | 未输入、未发送 | 未验证 |

## 可复用的观测结果

- DSH 先点左上新会话，再点主编辑区。工作区下拉框打开时焦点会落在「搜索工作区」，需要关闭浮层并重新点击正文。首次中英混合样本回读时中文丢失，只剩英文和编号，因不匹配未发送。用鼠标点 Edit → Select All，仅替换本轮测试草稿。纯英文对照及最终长样本均核对一致，仅发送长样本。结果页出现标题、回复和「发消息或创建任务」空输入区。未验证切换到另一工作区。
- TRAE 在 Agent 模式点击侧栏顶端「新建任务」。主区域显示 Build With TRAE，已选本地 openskydive。点击主编辑区后先看到焦点仍在页面，再次核对才确认进入输入区。发送前读取编辑器自身的文字，子文本可能截短。点击工具栏最右侧的上箭头后，项目下出现新任务、消息和带编号的回复。
- 两个宿主的消息历史视图都可能截短文本。完整性结论仅来自发送前对整个输入框的逐字比对。回复能证明宿主有响应，无法证明模型收到了每个字节。两个宿主均未提供 OpenSkydive 调用成功的证据，不能由 unavailable 推断具体安装故障。

## 复测样本

将两处 {id} 替换为同一个测试编号。本轮分别使用 DSH-127A 和 TRAE-127B。复测时换用新编号。仅要求只读状态，不触发业务操作。

```text
OpenSkydive test {id}. This is a read only message delivery check in a fresh conversation. Please call only the registered OpenSkydive tool once with op status to check whether the tool is connected. If you do not have that tool simply say unavailable. Never use a shell or any other tool. Do not inspect the screen or open files. Do not read project data or chat history. Do not open applications or change settings. Do not start a desktop session. Do not install anything or contact anyone. The only goal is to check that this complete text reached a new conversation and that the named tool is available. Do not report private data or environment details. Only reply with the test identifier and the connection status. The final identifier is {id}.
```

按仓库 inputLength 统计单位。编号是消息标记，与滑动窗口上限无关。尚需补测 Unicode、换行、首尾空格、旧草稿保护、切换项目和真实插件承接。Codex 需在允许操作该应用的环境中单独验收。
