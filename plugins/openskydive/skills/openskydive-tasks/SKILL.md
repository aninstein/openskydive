---
name: openskydive-tasks
description: 用户要求用 OpenSkydive 等待异步任务、跟踪事件、定时检查，或查询、暂停、恢复本机待办时使用。
---

调用 MCP 工具 `openskydive_task`。确认真实任务回执、等待条件和授权范围。先以 command 为 decide 预览，查询 connectors 确认已有的只读来源。避免重复注册，切勿重发结果未知的写操作。

在用户确认要创建时，结束当前桌面控制会话。新建 auto、wait、plan 或 schedule 时提供真实的 sourceAgent，Codex 用 codex，Claude Code 用 claude-code，TRAE 用 trae。例如 `{"command":"wait","sourceAgent":"codex","spec":{"goal":"等待一分钟后记录结果","sources":[{"type":"after","seconds":60}],"resume":"record"}}`。record 只留记录。需要宿主继续时检查返回的 resumeMode，不能承诺未建立的唤醒渠道。

用 list 或 status 查询；后续操作省略 sourceAgent。例如 status 的 spec 只传返回的 taskId。明确区分已排队和已执行。只按用户要求暂停、恢复或取消对应任务。
