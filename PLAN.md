# Skill Manager — macOS GUI（Rust + Tauri 2）实施计划

## Context

**要解决的问题**：AI agent 的 skill 目录高度碎片化——75 种 agent 各有各的全局目录（`~/.claude/skills`、`~/.codex/skills`、`~/.cursor/skills`…），每种还额外区分全局与项目级；`npx skills` 能装但装完实体散落各处，升级、去重、跨项目复用都很麻烦。

**预期结果**：一个 macOS 桌面应用——所有 skill 实体集中在一个中立仓库，一处看清「哪个 skill 链到了哪些 agent 的哪个作用域」，勾选即建链 / 取消即断链，在线搜索一键入库，一键批量更新，散落实体被标记出来并可手动逐个迁移。

---

## 一、已实测确认的事实（全部在隔离 `HOME` 中验证，非推测）

1. **`npx skills` 并不总是集中存放实体**。真实规则来自 bundle 里的 `isUniversalAgent(type) = (agents[type].skillsDir === ".agents/skills")`：
   - 选中的 agent 里**有 universal**（项目级目录为 `.agents/skills` 的那 21 个：codex、cursor、cline、gemini-cli、github-copilot、zed、warp、amp、opencode…）→ 实体放 `~/.agents/skills`，其余 agent 建软链指过去。实测输出：`✓ ~/.agents/skills/find-skills` / `universal: Cursor, Codex` / `symlinked: Claude Code`。
   - **没有 universal**（例如只选 claude-code）→ 实体直接落在 `~/.claude/skills/find-skills`，`~/.agents/skills` 根本不会被创建。
2. **`~/.agents/skills` 不是"中立仓库"**，它是 cline / zed / warp / dexto / kimi-code-cli / loaf 的**全局** skill 目录。把库设在这里意味着入库即对这些 agent 生效且无法单独关闭——**故本方案不用它当库**。
3. **codex 的全局目录是 `~/.codex/skills`**（`$CODEX_HOME/skills`），`.agents/skills` 只是它的**项目级**目录。CLI 假设 universal agent 全局也读 `~/.agents/skills` 因而不给它们建链，但该假设未必对所有 agent 成立（用户机器 `~/.codex/skills` 下就真实放着 5 个实体）。**本工具不沿用此假设**，所有 agent 目录一视同仁。
4. **暂存获取可行且零污染**（本方案地基，已实测）：在任意空目录内跑 `npx skills add <pkg> --skill <s> -a cline -y`（项目级，不带 `-g`），产出 `<cwd>/.agents/skills/<name>` 实体 + `<cwd>/skills-lock.json`，**用户 HOME 下无任何写入**。
5. **项目级 lock 格式**（`skills-lock.json`，version 1）含 `source / sourceType / skillPath / computedHash`(sha256)——`computedHash` 可直接用作"是否有更新"的判据。
6. 全局 lock（`~/.agents/.skill-lock.json`，version 3）是 CLI 自己的账本，本方案**不读不写**。
7. `npx skills ls --json` 可读，但冷启 3s（直接 `node <npx缓存>/skills/bin/cli.mjs` 只需 45ms）→ 读路径一律由 Rust 扫盘。
8. skills.sh 搜索接口：`GET https://skills.sh/api/search?q=<q>&limit=10[&owner=]` → `{ skills: [{ id, name, ..., installs }] }`（已实测返回真实结果）。
9. CLI 内置 75 个 agent 的目录映射（`skillsDir` / `globalSkillsDir`），可从 `dist/cli.mjs` 稳定提取。项目级大量 agent 共用 `.agents/skills`，**矩阵列必须按解析后的绝对目录去重**，否则会重复建链。

**已确认的决策**：中立库目录（默认 `~/.skills-store`）；所有 agent 目录（含 `~/.agents/skills`）都是可独立开关的普通目标；散落 skill **只检测标记 + 用户逐个点按迁移，绝不自动处理**；前端 React + TS + Vite + Tailwind；MVP 含仓库浏览/软链增删、skills.sh 在线搜索安装、批量更新。

---

## 二、核心架构

> **职责切分**：联网获取 / 版本比对 → 交给 `npx skills`，不重复实现。本地扫描 / 软链增删 / 库管理 → Rust 自己做。

```
获取（入库）：
  临时 staging 目录 → npx skills add <pkg> --skill <s> -a cline -y   （项目级，零污染 HOME）
                    → mv staging/.agents/skills/<name>  ~/.skills-store/<name>
                    → 读 staging/skills-lock.json，写入库的 manifest.json
                    → 删除 staging

放置（生效）：Rust 自建软链，库实体 ← 各目标目录
  ~/.agents/skills/<name>      -> ~/.skills-store/<name>   ☐ 独立开关（cline/zed/warp…）
  ~/.claude/skills/<name>      -> ~/.skills-store/<name>   ☐ 独立开关
  ~/.codex/skills/<name>       -> ~/.skills-store/<name>   ☐ 独立开关
  <proj>/.claude/skills/<name> -> ~/.skills-store/<name>   ☐ 独立开关

升级：staging 重新 add → 比对 computedHash 与 manifest 中旧值
     → 有变化则原地替换库实体（软链指向路径不变，所有目标自动生效，无需重建链）
```

| 操作 | 实现方 | 手段 |
|---|---|---|
| 入库 / 升级获取 | `npx skills` | staging 目录内 `skills add … -a cline -y` |
| 在线搜索 | Rust `reqwest` | `https://skills.sh/api/search`（CLI 的 `find` 是交互式的，不适合 GUI） |
| 扫描已装状态 | Rust | 直接读文件系统，毫秒级 |
| 建链 / 断链 | Rust | `std::os::unix::fs::symlink` / `fs::remove_file` |
| 库实体删除 | Rust | 先断掉所有指向它的软链，再删实体 + 更新 manifest |
| 迁移散落实体 | Rust | 备份 → move 入库 → 原位回填软链（仅用户点按触发） |

**安全红线**：断链只允许对 `symlink` 执行 `remove_file`；任何路径经 `symlink_metadata` 判定为真实目录一律拒绝删除并在 UI 报错。删库实体前必须先清理其全部反向引用。

**库结构**：
```
~/.skills-store/
├─ manifest.json        # 本工具维护：
│                       #   skills: name → {source, sourceType, skillPath, computedHash, installedAt, updatedAt}
│                       #   installs: name → [{ dir, mode: symlink|copy, copiedHash?, copiedAt? }]
└─ <skill-name>/SKILL.md …
```

`installs` 是复制模式的账本：软链接靠 `readlink` 就能反查，复制出去的副本却无法从文件系统本身判断"是谁放的"。记下复制时的 `copiedHash` 后，扫描时用 `实际副本哈希 vs copiedHash vs 库内实体哈希` 三者比较即可区分：一致 = `Copied`，副本变了或库更新了 = `Diverged`，没有记录 = `Unmanaged`（迁移候选）。

---

## 三、项目结构

```
skill-manager/
├─ package.json                  # React + TS + Vite + Tailwind
├─ src/
│  ├─ App.tsx                    # 左侧导航 + 右侧视图
│  ├─ views/{Library,Matrix,Discover,Scattered,Settings}.tsx
│  ├─ components/{SkillTable,LinkMatrix,DetailPanel,LogDrawer}.tsx
│  ├─ lib/api.ts                 # invoke() 封装 + 与 Rust 结构体对应的类型
│  └─ lib/events.ts              # listen("cli-log") 流式日志
├─ src-tauri/
│  ├─ Cargo.toml                 # tauri 2.11, tauri-plugin-dialog 2.7, tauri-plugin-store 2.4,
│  │                             # tauri-plugin-opener 2.5, serde/serde_json, reqwest(json,rustls),
│  │                             # serde_yaml, thiserror, tokio, uuid, which, tempfile(dev)
│  ├─ resources/agents.json      # 75 个 agent 的目录映射（构建期生成）
│  ├─ src/main.rs / lib.rs / commands.rs
│  └─ src/core/
│     ├─ agents.rs   # AgentDef 注册表加载 + 路径展开 + 安装检测
│     ├─ config.rs   # 库路径、项目列表、node 路径持久化
│     ├─ skillmd.rs  # SKILL.md frontmatter 解析（name/description）
│     ├─ store.rs    # 库枚举 + manifest.json 读写（本工具唯一账本）
│     ├─ scan.rs     # 目标目录扫描与条目分类
│     ├─ link.rs     # 建链/断链/失效链清理（含安全校验）
│     ├─ acquire.rs  # staging 获取：入库 / 升级（npx skills 封装 + 流式日志 + PATH 解析）
│     ├─ registry.rs # skills.sh 搜索
│     └─ migrate.rs  # 散落实体迁移（备份/移动/建链/回滚）
└─ scripts/gen-agents.mjs        # 从 skills 包 dist/cli.mjs 提取 agent 表 → resources/agents.json
```

---

## 四、Rust 内核数据模型

```rust
// agents.rs —— global_dir 需展开 home / XDG_CONFIG_HOME / CLAUDE_CONFIG_DIR / CODEX_HOME 等；
// eve、promptscript 的 globalSkillsDir 为 void 0 → None，仅项目级可用。
struct AgentDef { id: String, display_name: String, project_dir: String, global_dir: Option<PathBuf>, installed: bool }

// 目标目录：按解析后的绝对路径去重，一个目录可对应多个 agent
struct TargetDir { dir: PathBuf, scope: Scope, agent_ids: Vec<String>, exists: bool }

enum EntryKind {
    Managed,      // symlink → 库内实体（正常态）
    Copied,       // 真实目录，且 manifest 记录它是本工具复制过去的副本
    Diverged,     // 同上，但内容哈希已与库中实体不一致（本地改过或库里更新过）
    ForeignLink,  // symlink → 库外（如 ~/Documents/Skills/…，用户自建）
    Unmanaged,    // 真实目录且无复制记录 → 迁移候选
    Dangling,     // symlink 目标不存在 → 可清理
}
struct ScannedEntry { name: String, path: PathBuf, kind: EntryKind, target: Option<PathBuf> }

/** 安装方式。软链接=指向仓库，仓库更新即时生效；复制=独立副本，
    适用于软链接不可用的场景（副本要随项目提交 git、个别 agent 不跟随符号链接）。 */
enum InstallMode { Symlink, Copy }

struct SkillItem {           // 仓库视图一行
    name: String, path: PathBuf, description: Option<String>,      // 来自 SKILL.md frontmatter
    source: Option<String>, computed_hash: Option<String>, updated_at: Option<String>, // 来自 manifest.json
    linked_targets: Vec<PathBuf>,
}
```

### Tauri 命令清单

```
list_agents()                            -> Vec<AgentDef>
list_store_skills()                      -> Vec<SkillItem>
list_targets(scope, project?)            -> Vec<TargetDir>      // 去重后的目标目录
scan_target(dir)                         -> Vec<ScannedEntry>
install_skill(skill, target_dir, mode)   -> ()                  // 幂等；mode = Symlink | Copy
uninstall_skill(skill, target_dir)       -> ()                  // 删 symlink，或删本工具记录在册的副本
switch_mode(skill, target_dir, mode)     -> Result<()>          // 分叉时必须报错，不得静默覆盖
overwrite_copy(skill, target_dir)        -> ()                  // 用仓库版本重新复制，消除分叉
apply_matrix(Vec<{skill,target,op,mode}>)-> Vec<OpResult>       // 批量提交：装 / 卸 / 改方式
clean_dangling(dir)                      -> u32
acquire_skill(pkg, skill?)               -> AcquireResult       // staging 获取 → 入库
update_skill(name)                       -> UpdateResult        // 单个：staging 重装 → hash 比对 → 无变化则报"已是最新"
update_skills(names?)                    -> Vec<UpdateResult>   // 批量：省略 names 即全库
delete_from_store(skill, force)          -> DeleteResult        // 先列反向引用，确认后断链+删实体
list_backrefs(skill)                     -> Vec<PathBuf>        // 删除前查谁在链接它
search_registry(query, owner?)           -> Vec<RegistryHit>
list_scattered()                         -> Vec<ScatteredItem>  // Unmanaged 汇总（只读检测）
migrate_scattered(path, keep_backup)     -> MigrateResult       // 用户逐个点按触发
projects_add() / projects_list() / projects_remove()
```

CLI 子进程输出经 `app.emit("cli-log", line)` 流式推给前端日志抽屉。

---

## 五、关键实现细节（易踩坑）

1. **macOS GUI 的 PATH 问题（必做）**：Finder 启动的应用 `PATH` 只有 `/usr/bin:/bin:/usr/sbin:/sbin`，而用户 node 在 `~/.nvm/versions/node/v24.8.0/bin`。`acquire.rs` 启动时按序解析：① 设置页手填路径 → ② `which` crate → ③ 探测 `~/.nvm/versions/node/*/bin/node`、`/opt/homebrew/bin/node`、`/usr/local/bin/node` → ④ 兜底 `zsh -lic 'command -v node'`。结果缓存进 config；找不到时 UI 明确提示"未找到 Node，请在设置中指定"，不要静默失败。
2. **快路径**：定位到 `~/.npm/_npx/*/node_modules/skills/bin/cli.mjs` 时用 `node <path>` 直调（45ms vs 3s）；失败回落 `npx -y skills`。首次启动后台跑一次 `npx -y skills --version` 预热缓存。
3. **staging 落盘自检（防 CLI 版本漂移）**：本方案依赖「实体出现在 `staging/.agents/skills/`」这一行为。`acquire.rs` 执行后若该路径不存在，须兜底递归扫描整个 staging 找 `SKILL.md` 所在目录，仍找不到才报错并把 CLI 原始输出贴给用户。`-a cline` 的选择理由（cline 项目级目录恰为 `.agents/skills`）要写成代码注释，避免日后被误改。
4. **升级的原地替换**：软链指向 `~/.skills-store/<name>` 这个**路径**，所以替换实体时保持同名目录即可，所有软链自动生效、无需重建。替换顺序：新实体先落 `<name>.new` → 原子 rename 旧的为 `<name>.old` → rename 新的为 `<name>` → 删 `.old`，中途失败可回滚。
   **注意复制安装的副本不会自动跟随升级**——升级完成后，凡是 `mode: copy` 的安装点都会因为库内哈希变化而变成 `Diverged`。这是符合预期的（副本本就是独立的），UI 要如实标出来并提供「用仓库版本覆盖本地」，不要偷偷帮用户覆盖。
5. **软链形态**：全部用绝对路径指向库（库是中立目录，与目标不共享父树，相对链没有意义）。建链前 `create_dir_all` 目标目录。
6. **冲突处理**：目标已存在同名——指向同一实体的软链 → 幂等跳过；指向别处的软链 → 提示"将替换"，确认后重建；**真实目录 → 拒绝**，引导去「散落 skill」页走迁移流程。
7. **忽略项**：`.DS_Store`、`.` 开头条目、非目录条目一律跳过。macOS 大小写不敏感，skill 名比较统一转小写。
8. **项目发现**：不做全盘扫描。用户经 `tauri-plugin-dialog` 选目录登记并持久化；打开时探测该项目下已存在的 agent 目录。
9. **迁移（用户主动触发，逐个确认）**：备份到 `~/Library/Application Support/<bundle-id>/backups/<ts>/` → 移动实体到 `~/.skills-store/<name>` → 原位置建软链 → 校验软链可解析 → 写 manifest（`source` 记为 `null`，标注"本地迁移"）。任一步失败即回滚。库中已有同名时只提供"改名入库"或"取消"，**不覆盖**。
10. **首次启动引导**：用户机器上现有的 `~/.agents/skills` 9 个 + `~/.claude/skills` 16 个 + `~/.codex/skills` 5 个实体，在新方案下**全部属于「散落」**。首启后引导到散落页，说明可逐个迁移；不迁移也不影响这些 skill 继续工作。

---

## 六、界面设计

左侧导航：**仓库** / **全局 Agent** / **项目**（可增删）/ **发现** / **散落 skill** / **设置**。

- **仓库（Library）**：表格 = skill 名 / 描述（SKILL.md frontmatter）/ 来源仓库 / 更新时间 / 已链目标数，固定列宽、不做行内操作列——列表只负责浏览与选中，保持清爽。点行开右侧详情面板（描述、来源链接、当前所有链接位置），单个 skill 的操作统一收在详情面板底部。
  - **单独更新**（详情面板「检查更新」）：对单个 skill 走一次 staging 重装并比对 `computedHash`——有变化才原子替换实体，行徽章从「有更新」变「已更新」、页头待更新计数递减；无变化则明确回报「已是最新，无需更新」而不是空跑。进行中按钮转 spinner，日志抽屉实时输出。
  - **删除**（详情面板「从库删除」）：弹确认对话框，先列出所有指向它的软链接（反向引用），勾选「同时移除这些软链接」；无任何链接时文案切换为「可以安全删除」。默认连带清理，避免留下失效链接。
  - 顶部另有「批量更新」，语义等同于对全库逐个执行单独更新。
- **链接矩阵（Matrix）**：主界面。行 = 库中 skill，列 = 目标目录（scope 切换：全局 = 已安装 agent 的全局目录；项目 = 所选项目的目录）。列头只显示该目录覆盖的 agent 名，鼠标指向时用 tip 显示完整目录路径。
  - **两种安装方式并存**：页头有「软链接 / 复制」分段控件，决定点空格时用哪种方式装。单元格五态——软链接（绿 🔗）/ 复制（蓝 ⧉）/ 副本已分叉（琥珀）/ 未安装（空）/ 冲突（琥珀 ⚠，目录被同名真实目录占位，点击引导去散落页迁移）。
  - **点空格 = 按当前方式安装；点已装的格子 = 展开菜单**（改为另一种方式 / 从此处移除），把批量安装这个高频操作保持成一键，方式切换走菜单。
  - **分叉时禁止切换方式**：复制安装后，若副本内容哈希与库中实体不再一致（本地被改过，或库里更新过），菜单里的「改为软链接」置灰并说明原因——切换必然覆盖其中一边、会丢改动。改为提供「用仓库版本覆盖本地」这条明确的出路，或直接移除。分叉判定放在扫描阶段（`EntryKind::Diverged`），不是切换时才算。
  - 底部行动条按三类分别计数「+N 安装 / ⇄N 改方式 / −N 移除」，结果对话框也逐条区分（软链接安装 / 复制安装 / 改为复制 / 改为软链接 / 移除）。
- **发现（Discover）**：搜索框 → skills.sh 结果卡片（名称、`owner/repo@skill`、安装量、详情链接）→「入库」触发 staging 获取，日志抽屉实时显示。
- **散落 skill**：列出所有 `Unmanaged` 实体，显示路径、大小、是否与库中重名，每行一个「迁移到仓库」按钮 + 「一并回填软链」勾选。**无批量自动迁移入口**。同页附「失效软链」区块，可一键清理 `Dangling`。
- **设置**：库路径（改路径时提供整体迁移：移动实体 + 重建所有软链）、Node 路径、项目列表管理。

---

## 七、实施阶段

1. **脚手架**：`npm create tauri-app@latest`（React-TS）+ Tailwind；`scripts/gen-agents.mjs` 提取 75 agent 表到 `resources/agents.json`；`agents.rs` 加载并展开环境变量。
2. **只读内核**：`skillmd.rs` / `store.rs` / `scan.rs` + `list_agents / list_store_skills / list_targets / scan_target`，先用临时页面把 JSON 打到屏上验证。
3. **仓库视图 + 详情面板**。
4. **链接内核与矩阵**：`link.rs`（安全校验、幂等、冲突判定）+ `apply_matrix`；矩阵页 + 项目登记（dialog 插件）。
5. **获取内核**：`acquire.rs`（PATH 解析 + 快路径 + staging 自检 + 流式日志）→ `acquire_skill / update_skills / delete_from_store` + 日志抽屉。
6. **发现页**：`registry.rs` 调 skills.sh + 入库串联。
7. **散落检测与手动迁移**：`migrate.rs` + 散落页 + 失效链清理 + 首启引导。
8. **打包**：`tauri.conf.json` 配 macOS dmg（最小 12.0）、图标、窗口 1200×760；`npm run tauri build`。

---

## 八、验证

**单元测试**（`src-tauri` 内，`tempfile` 构造隔离目录树）：
- `link.rs`：建链幂等；对真实目录拒绝断链（必须返回 `Err`）；失效链识别与清理；`switch_mode` 在 `Diverged` 状态下必须返回 `Err` 而不是覆盖；卸载复制副本前必须核对 manifest 里有该安装记录。
- `scan.rs`：六种 `EntryKind` 分类正确（尤其 `Copied` / `Diverged` / `Unmanaged` 三者的边界）；`.DS_Store` 被忽略；共用 `.agents/skills` 的多个 agent 去重成一列。
- `store.rs`：manifest 读写往返；升级的原子替换（`.new`/`.old` 三步）中途失败可回滚。
- `migrate.rs`：move + 回填链成功；重名返回冲突而非覆盖。

**端到端（隔离 HOME，绝不动真实目录）**——沿用本次已验证的手法：
```bash
export H=/tmp/sm-e2e/home; mkdir -p $H/.claude/skills $H/.codex/skills /tmp/sm-e2e/proj/.claude/skills
```
1. 设置页把库指向 `/tmp/sm-e2e/store`，登记 `/tmp/sm-e2e/proj` 为项目。
2. 发现页搜 `react` → 应返回 `vercel-labs/agent-skills@vercel-react-best-practices` 等（接口已实测可用）→ 入库。
3. 确认实体出现在 `/tmp/sm-e2e/store/<name>`，`manifest.json` 有 `source`/`computedHash`，**且 `$H` 下无任何写入**（`find $H -name skills` 应为空——本次实测已确认零污染）。
4. 矩阵页方式选「软链接」点「`~/.claude/skills`」格 → 应用 → 出现指向库的绝对软链；再点该格选「从此处移除」→ 软链消失、实体仍在。
4b. 方式切「复制」装到 `~/.codex/skills` → 目标是**真实目录副本**而非软链，manifest 的 `installs` 有 `copiedHash`；手工 `echo x >> $H/.codex/skills/<name>/SKILL.md` 改动副本后重新扫描 → 该格变「已分叉」，菜单里「改为软链接」置灰，点「用仓库版本覆盖本地」后恢复为普通「复制」态。
5. 项目作用域勾选 `.claude/skills` → `/tmp/sm-e2e/proj/.claude/skills/<name>` 出现软链。
6. 手工 `mkdir $H/.claude/skills/fake-skill` → 散落页列出它、矩阵对应格显示 ⚠；点「迁移」后实体进库、原位置变软链、备份目录存在。
7. 批量更新 → 日志抽屉有 CLI 输出；对已是最新的 skill 应报「无更新」（hash 未变）而非重复替换。
8. 从库删除一个仍被链接的 skill → 应先列出全部反向引用要求确认，确认后软链与实体一并清除。

**打包后必验**：从 Finder（而非终端）双击启动 `.app`，确认 Node 解析与入库流程仍工作——这是最容易在开发期漏掉的回归点。

---

## 九、实施结果（2026-07-30 完成）

计划已全部落地。测试：**64 个单元测试 + 13 个 e2e**（其中 3 个联网的需 `-- --ignored` 跑），全绿。产物 `Skill Manager.app` / `.dmg`（aarch64, 最低 macOS 12.0）。

### 与计划的偏差

1. **universal agent 是 19 个不是 21 个**。计划里写 21，实际从 skills@1.5.21 提取出来是 19 个（`project_dir == ".agents/skills"`）。其余事实（75 个 agent、`eve`/`promptscript` 无全局目录、`~/.agents/skills` 是 cline/zed/warp 的全局目录）都与计划一致。

2. **矩阵格子多了一种 `foreign` 状态**。计划的界面设计写了五态，实现时发现 `ForeignLink` 和 `Dangling` 落在目标目录里也要有个说法——它们既不是冲突（可以直接接管，无需迁移），也不是未安装（点一下会替换掉现有的链接，用户该知道）。合并成第六态 `foreign`，点击即由本工具接管。

3. **仓库列表不再预告「有更新」**。计划的效果图里有「N 个有更新」徽章，但要知道有没有更新必须先联网跑一次 `skills add` 比对 hash——没检查就显示徽章等于瞎猜。改为只在「检查更新 / 批量更新」跑完后，按真实结果显示「已更新」或「已是最新」。

4. **`update_all` 是串行的**，10 个 skill 就要串 10 次 npx（每次约 10-20 秒）。日志抽屉会实时显示进度，但没有取消按钮。够用，但 skill 多了会难受。

### 实测发现的上游问题

`npx skills add <repo>` 对同一个仓库的返回**不稳定**：连跑三次分别报出 4 个 / 9 个 / 9 个 skill，偶尔声称目标 skill「not found」。这是上游的毛病。

我们能做的是保证它抽风时不弄丢用户的东西——获取失败会在替换实体**之前**返回错误（`store::atomic_replace` 的 `.new`/`.old` 三步换位保证中途失败可回滚），e2e 里 `step7` 专门守这条不变量：无论更新成功还是失败，库里实体的哈希都不能变。

### 开发期抓到的 bug

- **矩阵菜单在库里 skill 少时向上弹出被裁切**。`dropUp={ri >= rows.length - 3}` 在只有 3 个 skill 时对每一行都成立，菜单顶部被滚动容器切掉，分叉说明和置灰的「改为软链接」直接看不见——恰恰是最需要解释的那一格什么都没解释。加上「上方得真有位置」的条件后修复。这个 bug 在效果图阶段不会暴露，因为那时有 10 行假数据。
- **「在访达中显示」用展示形态拼路径**。`storePath.replace("~","")` 得到 `/.skills-store` 这种不存在的路径。改为后端另给一个 `storeFull` 绝对路径字段。

### 验收记录

隔离 HOME（`/tmp/sm-gui/home`，装了 claude-code / codex / cursor 三个 agent）下跑打包后的 `.app`，**并把 PATH 压成 Finder 那样的 `/usr/bin:/bin:/usr/sbin:/sbin`**：

- Node 解析链走到第 ③ 步命中 `/opt/homebrew/bin/node`（`which` 在最小 PATH 下必然失败）——计划里点名的回归点通过。
- 矩阵列正确识别出 Claude Code / Codex / Cursor 三列并去重；预先埋在 `~/.codex/skills/verify-change` 的真实目录被判为冲突并显示 ⚠。
- 软链接装 `android-adb` → 文件系统里是 `lrwxr-xr-x` 指向库的绝对路径；复制装 `grill-with-docs` → 是真实目录，且 manifest 的 `installs` 记下了 `copiedHash`（软链接不入账本）。
- 手工改副本 → 格子从蓝色「复制」变琥珀「已分叉」；菜单里「改为软链接」置灰并给出原因，「用仓库版本覆盖本地」执行后 `diff -r` 确认副本与库完全一致。
- 散落页列出 5 个未纳管实体 + 1 个失效软链接；`grill-with-docs` 的副本**不在**散落列表里（账本认得出是自己放的）。重名的 `verify-change` 自动建议改名为 `verify-change-local`，迁移后原位置变软链接、库里原有的同名实体未被覆盖、备份落在应用数据目录。
- 全程真实 `~/.claude`、`~/.codex`、`~/.agents` 未被写入（mtime 停在 7-16 / 7-21 / 7-28），真实 HOME 下没有产生 `~/.skills-store` 和应用数据目录。
