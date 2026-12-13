---
name: ops-studio
description: "一体化运维与数据工作台（SSH / SFTP / MySQL / PostgreSQL / SQLite / Redis / Elasticsearch）：通过 Astmora 加密凭证库统一管理服务器与数据资产并提供安全 MCP 排查工具。"
---

# Skill: ops-studio（运维工作台 · SSH / SQL / Redis / ES）

本插件由 Astmora 自动托管并同步挂载 MCP 服务 `plugin-ops-studio`，所有连接均来自 **Astmora 全局加密凭证库（Vault）**，凭据解密仅在服务端受控完成并写入审计日志，明文密码与私钥永不暴露给 AI 上下文。

## 可用 MCP 工具（`mcp_id: "plugin-ops-studio"`）
- `ops_list_assets`：列出所有已配置的 SSH、MySQL、PostgreSQL、SQLite、Redis 与 Elasticsearch 资产及分组/标签（零明文凭据）。
- `ssh_exec` / `sftp_list` / `sftp_read`：对 SSH 主机执行只读巡检、目录浏览与日志/配置读取。
- `db_list_tables` / `db_query`：查看 SQL 数据库列表、表结构并执行 SQL 查询（遵循连接只读保护）。
- `redis_scan` / `redis_exec`：安全扫描 Redis 键空间与执行缓存排查命令（禁止阻塞命令）。
- `es_search`：检索 Elasticsearch 集群索引与文档。

## 安全红线
1. 始终先调用 `ops_list_assets` 确认目标 `credential_id`、只读标志与标签（如 `prod` / `readonly`）。
2. 默认只执行只读排查命令；对 `prod` 环境的任何写入、删除或停服操作，必须先向用户明示影响并获得明确确认。
