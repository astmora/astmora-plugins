# Astmora Plugins (`astmora-plugins`)

Astmora 官方插件市场仓库（Official Plugin Marketplace），统一托管经过脱敏扫描与 SHA-256 校验的三类可安装资产：

| 目录 | 定位 | 说明 |
| :--- | :--- | :--- |
| `plugins/<id>/` | **原子插件（Skill + 适配层合一）** | 最小原子能力单元：`PLUGIN.yaml` + `SKILL.md` + 确定性 `scripts/` + `evals/` + 多模型蒸馏变体 `trained/*.md` + 可选 `config_schema` / 常驻 `adapter` |
| `sops/<id>/` | **技能包（SOP 组合与工作指导）** | 岗位/任务流工作指导：`SOP.yaml` + `SOP.md` + `QUALITY_BAR.md` + 主窗/子窗插件引用（安装时自动补装缺失的依赖插件） |
| `blueprints/<id>.yaml` | **专家角色模板（Blueprints）** | 开箱即用的智能体人设、权限与 SOP/插件组合配方 |
| `registry.json` | **市场全局索引** | 由 `tools/build_registry.py` 经脱敏扫描与 `tree_sha256` 校验后自动生成 |

## 贡献与审核

本仓库接受社区贡献：Fork → 提 PR → 自动闸门 → 维护者审核 → 合入。

- 资产规范与闸门说明：[CONTRIBUTING.md](CONTRIBUTING.md)
- 提 PR 前必须本地通过 `python3 tools/build_registry.py --check` 与 `python3 tools/check_registry_sync.py`
- 安全问题请勿开公开 Issue，使用 GitHub 的 Private vulnerability reporting
