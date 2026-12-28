# Changelog

## 2.0.0
- 从纯解析抽取升级为**办公文档全链路读写与视觉质检套件**；
- 新增四大确定性原子插件：`ppt-maker`（零依赖 16:9 专业 PPT 生成）、`excel-maker`（动态公式报表 + 原生图表 + LibreOffice 重算零报错审计）、`word-maker`（商务 Word/PDF 排版生成）、`office-visual-qa`（无头渲染 + 总览拼图 + 版面缺陷自动拦截）；
- 同步升级 `SOP.md` 与 `QUALITY_BAR.md` 为 `Probe → Build → Verify → Deliver` 闭环标准。

## 1.0.0
- 首个可训练发布版：源自智能中枢自主采风吸收（microsoft/markitdown + jsvine/pdfplumber 经验提炼），包含 `office_probe.py`、`office_extract.py` 与多轮沙箱评测集 `evals/`。
