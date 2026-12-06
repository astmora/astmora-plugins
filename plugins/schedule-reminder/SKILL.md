---
name: schedule-reminder
description: 使用宿主 `schedule` 工具精准管理一次性提醒、延后复查与周期日程，实现“承诺必回响”。
tools:
  - schedule
  - memory_write
---

# Skill: schedule-reminder（日程与自主定时提醒）

1. 相对时间提醒（如“10 分钟后关火 / 2 小时后吃药”）调用 `schedule(action="add", delay=..., target="main", content=...)`。
2. 明确时间点（如“今晚 18:30 提醒拿快递”）调用 `schedule(action="add", run_at="YYYY-MM-DD HH:MM", target="main", content=...)`；周期日程用 5 段 Asia/Shanghai `cron`。
3. 设完后把工具返回的 `next_fire_at_local` 清楚告知用户；用户说“取消/改期”时先 `schedule(action="list")` 找到准确 ID 再 `cancel` 并重建。
