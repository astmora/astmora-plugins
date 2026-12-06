# 贡献指南

本仓库是 Astmora 官方插件市场，接受社区贡献：Fork → 提 PR → 自动闸门 → 维护者审核 → 合入。

## 流程

1. Fork 本仓库，在自己的分支上改动。
2. 本地跑通下面两条闸门命令。
3. 提 PR，填完模板里的自检清单。
4. CI 会跑同样的闸门；维护者按 `CODEOWNERS` 审批。
5. 合入 `main`。

## 资产规范

| 目录 | 必需文件 | 可选 |
| :--- | :--- | :--- |
| `plugins/<id>/` | `PLUGIN.yaml`、`SKILL.md`、`meta.yaml` | `scripts/`（确定性脚本）、`evals/`、`trained/*.md` |
| `sops/<id>/` | `SOP.yaml`、`SOP.md`（或 `PROMPT.md`） | `QUALITY_BAR.md`、`CHANGELOG.md` |
| `blueprints/<id>.yaml` | 单个 YAML | — |

两条硬规则：

- SOP **不得自带 `skills/` 目录**，只能引用插件；引用的插件必须存在。
- 蓝图的 `permission_mode` 只能是 `read_only` 或 `workspace_write`。

## 必须通过的闸门

依赖：Python 3.10+ 与 PyYAML。

```bash
python3 tools/build_registry.py --check   # 脱敏扫描 + base_sha256 + 引用完整性 + tree_sha256
python3 tools/check_registry_sync.py      # registry.json 必须与目录树一致
```

改过任何资产后，必须重新生成索引（`python3 tools/build_registry.py`）并把 `registry.json` 一起提交。

闸门会直接拒绝：

- 用户主目录路径（`/home/<user>/`、`C:\Users\<user>\`）
- 私网 IP（`10.x`、`192.168.x`）与 Tailscale CGNAT（`100.64–127.x`）
- 密钥：`sk-…`、`gh[pousr]_…`、`-----BEGIN … PRIVATE KEY-----`
- 私有运行时产物：`.data/`、`memory.md`、`agent.json`
- 符号链接
- `meta.yaml` 的 `base_sha256` 与 `SKILL.md` 不一致（可用 `--fix-hashes` 回写）
- SOP 引用不存在的插件
- 蓝图 `permission_mode` 非法

## 客户端还会再扫一遍

安装时 Astmora 会用 `static_scan_pack` 做零信任扫描，命中 Critical 直接拒载，包括：清单缺失或非法、符号链接、路径穿越、不透明可执行二进制、隐藏 Unicode 控制字符、内嵌密钥、`curl | sh` 管道、破坏性 shell 命令、敏感凭据访问、不安全的声明式 hook（事件、动作、脚本路径、载荷）。

所以请在 PR 里写清脚本用途、需要访问的域名和外部工具——声明清楚比事后被拦更省事。

## 不要提交

- 真实密钥、令牌、私有主机名、内部服务地址
- 编译后的二进制
- 与插件功能无关的个人数据

## 信任模型现状

索引里的 `tree_sha256` 保证「与目录树一致」，`publisher_pubkey` 与 `signature` 目前为 `null`——发布者签名尚未启用，来源可信性仍依赖仓库的审核流程。

## 安全上报

安全问题请不要开公开 Issue，使用 GitHub 的 Private vulnerability reporting。
