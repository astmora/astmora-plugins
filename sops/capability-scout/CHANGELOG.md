# Changelog

## 1.0.1
- 修正元工具名指引（`capability_pkg` 负责市场安装/发版、`capability_registry` 负责注册包、`capability_forge` 负责写技能与实弹验收）。
- 增强 GitHub 热门项目检索经验：先用全网 `web_search` 摸头部项目，再用 `source="github"` 配合短词 + `stars:>500` 避免严格 AND 漏掉高星项目；`scout_dedup.py` 排除元能力包自匹配。

## 1.0.0
- 初始版本：提供全域开源能力发现、本地去重脚本 `scripts/scout_dedup.py`、零信任 README 评估、赋能型 `SKILL.md` 提炼与市场发布工作流。
