## 变更类型

- [ ] 新增插件 / SOP / 蓝图
- [ ] 修改现有资产
- [ ] 删除资产
- [ ] 工具或索引（`tools/`、`registry.json`）

## 变更说明

<!-- 做了什么、为什么。删除资产请说明替代方案。 -->

## 自检（必填）

- [ ] `python3 tools/build_registry.py --check` 通过
- [ ] `python3 tools/check_registry_sync.py` 通过（改过资产就必须重新生成 `registry.json`）
- [ ] 不含密钥、用户主目录路径、私网 IP、内部主机名
- [ ] 不含编译二进制与符号链接
- [ ] 如含 `scripts/`：脚本是确定性的，用途已在说明里写清
- [ ] 如需联网或外部工具：已写明域名与工具名

## 关联 Issue

<!-- #123 -->
