#!/usr/bin/env node
// 从 skills CLI 的 dist/cli.mjs 中提取 agent 目录映射，生成
// src-tauri/resources/agents.json。
//
// 为什么不直接 import 那个 bundle：它是 CLI 入口，导入即执行。
// 这里改为把 `const agents = {…}` 这一段源码抠出来，在受控的替身环境里求值——
// home 之类的路径变量替换成 {HOME} 占位符，由 Rust 在运行时按当前环境展开，
// 这样生成的 JSON 不会把生成机器的绝对路径固化进去。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { homedir } from "node:os";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src-tauri/resources/agents.json");

/* ---------- 1. 定位 skills 包 ---------- */
function findCli() {
  const fromArg = process.argv[2];
  if (fromArg) return fromArg;

  const npxRoot = join(homedir(), ".npm/_npx");
  if (existsSync(npxRoot)) {
    const hit = execSync(
      `find ${JSON.stringify(npxRoot)} -maxdepth 6 -path "*skills/dist/cli.mjs" 2>/dev/null | head -1`,
      { encoding: "utf8" }
    ).trim();
    if (hit) return hit;
  }
  // 没有缓存就先拉一次（只为拿到包，不执行任何安装动作）
  execSync("npx -y skills --version", { stdio: "ignore" });
  const hit = execSync(
    `find ${JSON.stringify(npxRoot)} -maxdepth 6 -path "*skills/dist/cli.mjs" 2>/dev/null | head -1`,
    { encoding: "utf8" }
  ).trim();
  if (!hit) throw new Error("找不到 skills CLI 的 dist/cli.mjs，可手动传路径作为第一个参数");
  return hit;
}

const cliPath = findCli();
const src = readFileSync(cliPath, "utf8");

/* ---------- 2. 抠出 `const agents = {…};` ---------- */
const start = src.indexOf("const agents = {");
if (start < 0) throw new Error("cli.mjs 结构变了：找不到 `const agents = {`");
let i = src.indexOf("{", start);
let depth = 0;
let end = -1;
for (; i < src.length; i++) {
  const ch = src[i];
  if (ch === "{") depth++;
  else if (ch === "}") {
    depth--;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  } else if (ch === '"' || ch === "'" || ch === "`") {
    // 跳过字符串字面量，避免里面的花括号干扰配对
    const quote = ch;
    for (i++; i < src.length; i++) {
      if (src[i] === "\\") i++;
      else if (src[i] === quote) break;
    }
  }
}
if (end < 0) throw new Error("cli.mjs 结构变了：agents 对象括号未闭合");
const objectSource = src.slice(src.indexOf("{", start), end);

/* ---------- 3. 在替身环境里求值 ---------- */
const P = {
  home: "{HOME}",
  configHome: "{CONFIG_HOME}",
  codexHome: "{CODEX_HOME}",
  claudeHome: "{CLAUDE_HOME}",
  vibeHome: "{VIBE_HOME}",
  hermesHome: "{HERMES_HOME}",
  autohandHome: "{AUTOHAND_HOME}",
  grokHome: "{GROK_HOME}",
};

// existsSync 一律返回 false，同时把探测过的路径记下来——
// 这正好是 detectInstalled 的判据集合（源码里几乎都是 `a || b` 形式，
// 全返回 false 才能把每个分支都走到）。
let probed = [];
const stubExistsSync = (p) => {
  probed.push(String(p));
  return false;
};
const stubJoin = (...parts) =>
  parts
    .filter((p) => p !== undefined && p !== null && p !== "")
    .join("/")
    .replace(/\/+/g, "/");

const factory = new Function(
  "join",
  "existsSync",
  "home",
  "configHome",
  "codexHome",
  "claudeHome",
  "vibeHome",
  "hermesHome",
  "autohandHome",
  "grokHome",
  "process",
  "getOpenClawGlobalSkillsDir",
  "isZCodeInstalled",
  "isKimchiInstalled",
  `return (${objectSource});`
);

const agents = factory(
  stubJoin,
  stubExistsSync,
  P.home,
  P.configHome,
  P.codexHome,
  P.claudeHome,
  P.vibeHome,
  P.hermesHome,
  P.autohandHome,
  P.grokHome,
  { env: {}, cwd: () => "{CWD}", platform: process.platform },
  () => `${P.home}/.openclaw/skills`,
  () => false,
  () => false
);

/* ---------- 4. 归一化输出 ---------- */
const out = [];
for (const [id, def] of Object.entries(agents)) {
  probed = [];
  try {
    const r = def.detectInstalled?.();
    // detectInstalled 是 async 的，但 stub 下同步就跑完了，probed 已填好
    if (r && typeof r.then === "function") r.catch(() => {});
  } catch {
    /* 探测逻辑取不到就退化为「无判据」，Rust 侧按目录是否存在兜底 */
  }
  out.push({
    id,
    display_name: def.displayName ?? def.name ?? id,
    project_dir: def.skillsDir ?? null,
    global_dir: typeof def.globalSkillsDir === "string" ? def.globalSkillsDir : null,
    detect_paths: [...new Set(probed)],
  });
}
out.sort((a, b) => a.id.localeCompare(b.id));

const version = JSON.parse(
  readFileSync(join(cliPath, "../../package.json"), "utf8")
).version;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  JSON.stringify({ generated_from: `skills@${version}`, agents: out }, null, 2) + "\n"
);

const universal = out.filter((a) => a.project_dir === ".agents/skills").length;
console.log(
  `✓ ${out.length} 个 agent → ${OUT}\n` +
    `  其中 universal（项目级目录为 .agents/skills）${universal} 个，` +
    `无全局目录 ${out.filter((a) => !a.global_dir).length} 个`
);
