export type Locale = "zh" | "en";

const DICT = {
  zh: {
    hub: "项目总览",
    myWork: "我的待办",
    workItems: "工作项",
    cycles: "迭代周期",
    modules: "功能模块",
    intake: "需求收件箱",
    prd: "文档与 PRD",
    canvas: "交互画布",
    apiSpecs: "API 集合与契约",
    qa: "自动化测试与用例",
    searchHint: "全局搜索 PRD / 任务 / 画面 (⌘K)",
    offlineMode: "本地工作台",
  },
  en: {
    hub: "Project Hub",
    myWork: "My Work",
    workItems: "Work Items",
    cycles: "Cycles",
    modules: "Modules",
    intake: "Intake",
    prd: "Pages & PRD",
    canvas: "Flow Canvas",
    apiSpecs: "API & Mock",
    qa: "QA & Automation",
    searchHint: "Search PRDs / Items / Screens (⌘K)",
    offlineMode: "Local Workbench",
  },
} as const;

export function t(locale: Locale, key: keyof (typeof DICT)["zh"]): string {
  return DICT[locale][key] ?? key;
}
