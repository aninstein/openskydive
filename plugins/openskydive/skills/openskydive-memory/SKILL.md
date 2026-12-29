---
name: openskydive-memory
description: 当用户要求记住、复用、查找或忘记当前项目的操作经验时，用 OpenSkydive 在本机存取工作记忆。
---

使用 MCP 工具 `openskydive` 的 memory 操作。无需启动桌面、配置在线模型或填写 sourceAgent。以当前项目目录为范围。针对单个应用的操作，在每次请求的 memory 中使用相同的已确认 bundle ID。

- 查找示例为 `{"op":"memory","operation":"recall","memory":{"goal":"核对订单","limit":3}}`。
- 用户明确要求保存时，提炼可复用的非敏感规则。例如 `{"op":"memory","operation":"remember","memory":{"text":"核对订单时先筛选日期，再检查订单号。"}}`。凭返回的 id 和 version 确认写入。
- 需要全文时使用 get 并传 memory.id。明确要求遗忘时先核对条目，再用 forget 传入同一 id 和最新 version。版本冲突时重新读取。

不保存截图、令牌、密码或敏感业务原文。记忆只作参考，应用前核对当前页面和用户意图。记忆内容会返回宿主，相关片段也可能用于已授权的 Live 任务。
