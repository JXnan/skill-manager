// 效果图用的仿真数据。取自 PLAN.md 中已实测的真实来源仓库与目录映射，
// 保证效果图里的路径、包名、agent 名与实际产品一致。

export const STORE_PATH = "~/.skills-store";

export type StoreSkill = {
  name: string;
  desc: string;
  source: string | null; // null = 本地迁移入库
  updatedAt: string;
  hash: string;
  links: string[]; // 已建链的目标目录
  hasUpdate?: boolean;
};

export const storeSkills: StoreSkill[] = [
  {
    name: "android-adb",
    desc: "通过 adb 驱动 Android 设备：截图、点击、录屏与日志抓取",
    source: "httprunner/skills",
    updatedAt: "2026-03-06",
    hash: "1ee7296",
    links: ["~/.claude/skills", "~/.agents/skills"],
  },
  {
    name: "darwin-skill",
    desc: "macOS 系统自动化：窗口管理、快捷键模拟与系统设置读写",
    source: "alchaincyf/darwin-skill",
    updatedAt: "2026-06-17",
    hash: "7c7b790",
    links: ["~/.claude/skills", "~/.codex/skills", "~/.agents/skills"],
    hasUpdate: true,
  },
  {
    name: "find-skills",
    desc: "在 skills.sh 生态中检索并推荐合适的 skill",
    source: "vercel-labs/skills",
    updatedAt: "2026-02-09",
    hash: "c2f3117",
    links: ["~/.claude/skills"],
  },
  {
    name: "flutter-architecting-apps",
    desc: "Flutter 应用分层架构指南：状态管理、依赖注入与目录约定",
    source: "flutter/skills",
    updatedAt: "2026-03-23",
    hash: "fb3521d",
    links: ["~/.claude/skills", "~/.cursor/skills"],
  },
  {
    name: "grill-with-docs",
    desc: "拿官方文档逐条盘问实现，逼出与文档不符的写法",
    source: "mattpocock/skills",
    updatedAt: "2026-07-16",
    hash: "5fdcdee",
    links: [],
  },
  {
    name: "huashu-design",
    desc: "中文话术与文案设计：产品文案、错误提示与引导语",
    source: "alchaincyf/huashu-design",
    updatedAt: "2026-06-08",
    hash: "55ff7cc",
    links: ["~/.agents/skills"],
  },
  {
    name: "karpathy-guidelines",
    desc: "Andrej Karpathy 的工程与模型训练经验准则",
    source: "forrestchang/andrej-karpathy-skills",
    updatedAt: "2026-04-15",
    hash: "e119339",
    links: ["~/.claude/skills", "~/.agents/skills"],
  },
  {
    name: "product-designer",
    desc: "产品设计全流程：需求拆解、信息架构与交互稿评审",
    source: "borghei/claude-skills",
    updatedAt: "2026-03-23",
    hash: "fe3fbea",
    links: ["~/.claude/skills"],
    hasUpdate: true,
  },
  {
    name: "sleek-design-mobile-apps",
    desc: "移动端视觉设计规范：栅格、层次、动效与暗色适配",
    source: "sleekdotdesign/agent-skills",
    updatedAt: "2026-03-23",
    hash: "d7643b9",
    links: ["~/.claude/skills", "~/.cursor/skills"],
  },
  {
    name: "verify-change",
    desc: "改动完成后端到端验证：跑起来看行为，而不是只跑测试",
    source: null,
    updatedAt: "2026-07-28",
    hash: "本地迁移",
    links: ["~/.claude/skills"],
  },
];

export type Target = {
  dir: string;
  agents: string[];
  exists: boolean;
};

// 全局作用域目标目录（按解析后的绝对目录去重，一个目录可覆盖多个 agent）
export const globalTargets: Target[] = [
  { dir: "~/.claude/skills", agents: ["Claude Code"], exists: true },
  { dir: "~/.agents/skills", agents: ["Cline", "Zed", "Warp", "Dexto"], exists: true },
  { dir: "~/.codex/skills", agents: ["Codex"], exists: true },
  { dir: "~/.cursor/skills", agents: ["Cursor"], exists: true },
  { dir: "~/.gemini/skills", agents: ["Gemini CLI"], exists: true },
  { dir: "~/.copilot/skills", agents: ["GitHub Copilot"], exists: false },
];

export const projectTargets: Target[] = [
  { dir: ".claude/skills", agents: ["Claude Code"], exists: true },
  { dir: ".agents/skills", agents: ["Codex", "Cursor", "Cline", "Zed", "Warp", "Gemini CLI"], exists: true },
  { dir: ".windsurf/skills", agents: ["Windsurf"], exists: false },
];

export const projects = [
  "~/Documents/Demo/rust/skill-manager",
  "~/Documents/Demo/flutter/wechat-helper",
  "~/work/api-gateway",
];

/** 目标目录被同名真实目录（未纳管实体）占位，无法安装 */
export const conflicts: Record<string, string[]> = {
  "grill-with-docs": ["~/.codex/skills"],
};

/**
 * 以「复制」方式安装的位置（其余已安装位置默认是软链接）。
 * 复制适用于软链接不可用的场景：目标目录要随项目提交进 git、
 * 或个别 agent 不跟随符号链接。
 */
export const copyInstalls: Record<string, string[]> = {
  "darwin-skill": ["~/.codex/skills"],
  "flutter-architecting-apps": ["~/.cursor/skills"],
  "sleek-design-mobile-apps": ["~/.cursor/skills"],
};

/**
 * 复制安装后两边内容已不一致——本地被改过，或仓库里的实体更新过。
 * 这种状态下禁止直接切换安装方式：切换必然要覆盖其中一边，会丢改动。
 */
export const divergedCopies: Record<string, string[]> = {
  "darwin-skill": ["~/.codex/skills"],
};

/** 项目作用域下的既有安装（项目里常用复制，便于随 git 一起提交） */
export const projectInstalls: Record<
  string,
  { dir: string; mode: "symlink" | "copy"; diverged?: boolean }[]
> = {
  "android-adb": [{ dir: ".claude/skills", mode: "symlink" }],
  "darwin-skill": [{ dir: ".claude/skills", mode: "symlink" }],
  "flutter-architecting-apps": [
    { dir: ".claude/skills", mode: "symlink" },
    { dir: ".agents/skills", mode: "copy" },
  ],
  "karpathy-guidelines": [{ dir: ".agents/skills", mode: "copy", diverged: true }],
  "verify-change": [{ dir: ".claude/skills", mode: "symlink" }],
};

export type Scattered = {
  name: string;
  dir: string;
  agent: string;
  size: string;
  duplicate?: boolean;
};

export const scattered: Scattered[] = [
  { name: "analysis", dir: "~/.claude/skills", agent: "Claude Code", size: "24 KB" },
  { name: "autonomous-coding", dir: "~/.claude/skills", agent: "Claude Code", size: "56 KB" },
  { name: "autonomous-pm", dir: "~/.claude/skills", agent: "Claude Code", size: "48 KB" },
  { name: "brainstorming", dir: "~/.claude/skills", agent: "Claude Code", size: "12 KB" },
  { name: "flutter-layout-check", dir: "~/.claude/skills", agent: "Claude Code", size: "88 KB" },
  { name: "flutter-smoke-run", dir: "~/.claude/skills", agent: "Claude Code", size: "32 KB" },
  { name: "frontend-design", dir: "~/.claude/skills", agent: "Claude Code", size: "16 KB" },
  { name: "gen-docs", dir: "~/.claude/skills", agent: "Claude Code", size: "40 KB" },
  { name: "skill-writer", dir: "~/.claude/skills", agent: "Claude Code", size: "20 KB" },
  { name: "verify-change", dir: "~/.claude/skills", agent: "Claude Code", size: "18 KB", duplicate: true },
  { name: "grill-me", dir: "~/.codex/skills", agent: "Codex", size: "14 KB" },
  { name: "hatch-pet", dir: "~/.codex/skills", agent: "Codex", size: "9 KB" },
  { name: "lyra", dir: "~/.codex/skills", agent: "Codex", size: "22 KB" },
  { name: "neat-freak", dir: "~/.codex/skills", agent: "Codex", size: "11 KB" },
  { name: "storage-analyzer", dir: "~/.codex/skills", agent: "Codex", size: "17 KB" },
];

export const danglingLinks = [
  { path: "~/.claude/skills/old-design-review", target: "~/Documents/Skills/claude-skills/old-design-review" },
  { path: "~/.cursor/skills/legacy-linter", target: "~/.agents/skills/legacy-linter" },
];

export type Hit = {
  pkg: string;
  skill: string;
  installs: string;
  desc: string;
  inStore?: boolean;
};

export const searchHits: Hit[] = [
  {
    pkg: "vercel-labs/agent-skills",
    skill: "vercel-react-best-practices",
    installs: "588.4K",
    desc: "React 与 Next.js 最佳实践：Server Components、缓存策略与渲染边界",
  },
  {
    pkg: "vercel-labs/agent-skills",
    skill: "vercel-react-native-skills",
    installs: "176.4K",
    desc: "React Native 工程规范：导航、原生模块桥接与性能排查",
  },
  {
    pkg: "vercel-labs/agent-skills",
    skill: "vercel-react-view-transitions",
    installs: "88.2K",
    desc: "使用 View Transitions API 实现页面间连续动效",
  },
  {
    pkg: "google-labs-code/stitch-skills",
    skill: "react:components",
    installs: "50.5K",
    desc: "从设计稿生成结构合理的 React 组件与样式",
  },
  {
    pkg: "callstackincubator/agent-skills",
    skill: "react-native-best-practices",
    installs: "21.1K",
    desc: "Callstack 团队的 RN 架构与发布流程建议",
  },
  {
    pkg: "vercel-labs/json-render",
    skill: "react",
    installs: "5K",
    desc: "把 JSON schema 渲染成 React 表单与视图",
  },
];
