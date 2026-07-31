<div align="center">

<img src="src-tauri/icons/128x128.png" alt="Skill Manager" width="96" height="96">

# Skill Manager

**集中管理 AI agent 的 skill：实体只存一份，其余目录放软链接。**

[![CI](https://github.com/JXnan/skill-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/JXnan/skill-manager/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)
![Built with](https://img.shields.io/badge/Rust%20%2B%20Tauri%202-000?logo=tauri)

</div>

<div align="center">
  <img src="docs/screenshots/matrix.png" alt="链接矩阵：skill × agent 目录的网格，勾一格装一个" width="900">
  <p><em>链接矩阵——横轴是 agent 目录，纵轴是库里的 skill，点空格安装，点已装的格子切换方式或移除</em></p>
</div>

---

## 解决什么问题

75 种 agent 各有各的 skill 目录（`~/.claude/skills`、`~/.codex/skills`、`~/.cursor/skills`…），每种还额外区分全局与项目级。`npx skills` 能装，但装完实体散落各处——升级要一个一个来，同一个 skill 想给三个 agent 用就得存三份，哪个目录里放了什么全靠记。

Skill Manager 把实体收进一个中立仓库（默认 `~/.skills-store`），其余目录只放指向它的**软链接**或**副本**。升级时原地换掉仓库里的实体，所有软链接自动生效。

## 能做什么

- **一张矩阵管全部**——skill × agent 目录的网格，勾一格装一个，批量提交
- **两种安装方式**——软链接（跟随升级）或复制（可随项目提交 git），可随时切换
- **一处升级，处处生效**——原地替换仓库实体，已建立的软链接无需重建
- **收编散落实体**——扫出各 agent 目录里未纳管的 skill，逐条迁移进库并回填软链接
- **在线搜索入库**——直接搜 skills.sh 并入库，全程不写你的 HOME
- **全局 + 项目级**——登记项目后，项目内的 `.claude/skills`、`.agents/skills` 一并纳入矩阵
- **不删你的东西**——真实目录只有在账本里查得到才允许删除，其余一律拒绝并报错

<table>
<tr>
<td width="50%"><img src="docs/screenshots/library.png" alt="仓库页"></td>
<td width="50%"><img src="docs/screenshots/scattered.png" alt="散落 skill 页"></td>
</tr>
<tr>
<td><b>仓库</b>——所有实体存一份，右侧能看到它被装到了哪些位置</td>
<td><b>散落 skill</b>——扫出直接躺在 agent 目录里的实体，逐条收编，原位留下软链接</td>
</tr>
</table>

## 安装

目前没有预编译产物，需要自行构建。

**前置要求**

| 依赖 | 用途 | 备注 |
|---|---|---|
| [Node.js](https://nodejs.org) | 构建前端；运行时用 `npx skills` 拉取 skill | 装完仍然需要它——不过只有「发现」页的入库与升级会用到，本地扫描、建链、迁移全程不碰 Node |
| [Rust](https://rustup.rs) ≥ 1.77 | 编译内核与 Tauri 应用 | |
| 系统依赖 | 仅 Linux 需要（WebKitGTK 等） | 见 [CONTRIBUTING.md](CONTRIBUTING.md#在-linux-上打包) |

**构建**

```bash
git clone https://github.com/JXnan/skill-manager.git
cd skill-manager
npm install
npm run tauri build
```

产物在 `src-tauri/target/release/bundle/`：macOS 出 `.app` 与 `.dmg`，Linux 出 `.deb` 与 `.AppImage`。首次构建约八分钟（release 开了 LTO）。

> **macOS 用户注意**：包只有 ad-hoc 签名，从别的机器拿到会被 Gatekeeper 拦下并提示「已损坏」。这不是包坏了，执行 `xattr -dr com.apple.quarantine "/Applications/Skill Manager.app"` 即可。详见 [CONTRIBUTING.md](CONTRIBUTING.md#关于签名给别人用之前先看这段)。

## 快速上手

1. **创建仓库**——首次打开停在「仓库」页，点一下创建 `~/.skills-store`（路径可在设置页改）
2. **拿到 skill**——去「发现」页搜 skills.sh 并入库；已经散落在各处的，去「散落 skill」页迁移进库
3. **装到 agent**——去「链接矩阵」页，勾选 skill × 目录的交叉格，选软链接或复制，提交
4. **管项目**——设置页登记项目目录后，该项目的 `.claude/skills`、`.agents/skills` 会作为新的列出现在矩阵里

入库**不等于**生效——实体进了仓库还得在矩阵里配置一次，才会出现在 agent 目录下。这是刻意的：仓库是中立的，装到哪由你决定。

## 工作原理

### 两种安装方式

- **软链接**：目标目录下放一个指向仓库的绝对路径软链接。仓库一升级，所有目标立即生效。
- **复制**：放一份独立副本。适合副本要随项目提交 git、或个别 agent 不跟随符号链接的场景。

副本不会跟随升级，所以升级后所有 copy 安装点都会变成**已分叉**。这是符合预期的，界面会如实标出并提供「用仓库版本覆盖本地」，**不会偷偷替用户覆盖**。分叉状态下禁止切换安装方式——切换必然要覆盖其中一边，会丢改动。

复制安装必须记账（`manifest.json` 的 `installs`）：软链接靠 `readlink` 就能反查，但复制出去的副本在文件系统里和用户自己放的目录长得一模一样，没有账本就分不清「本工具装的副本」和「散落的未纳管实体」。

### 六种条目状态

扫描目标目录时每个条目归为一类，后续所有删除动作都以此为前提：

| 状态 | 含义 |
|---|---|
| `Managed` | 软链接 → 库内实体（正常态） |
| `Copied` | 在册的副本，内容与库一致 |
| `Diverged` | 在册的副本，但内容已与库不一致 |
| `ForeignLink` | 软链接 → 库外，用户自建 |
| `Unmanaged` | 真实目录且无记录 → 迁移候选 |
| `Dangling` | 软链接目标不存在 → 可清理 |

**安全红线**：只有 `symlink` 才允许 `remove_file`；真实目录只有在 manifest 里查得到复制记录才允许删除，其余一律拒绝并报错。宁可把自己的副本误判成 `Unmanaged`（多问用户一次），也绝不能把用户的目录误判成自己的副本（删掉别人的东西）。

> 库内实体本身也可以是一条指向库外的软链接——把自己维护的 skill 目录「引用」进库，改源码即刻生效，不必每次重新入库。

### 职责边界

**联网获取与版本比对交给 `npx skills`，不重复造。** 本地扫描、建链、库管理由 Rust 自己做——CLI 冷启要 3 秒，而直接扫盘只要毫秒级，读路径不该走子进程。

| 操作 | 实现方 |
|---|---|
| 入库 / 升级获取 | `npx skills`（暂存目录内 `add … -a cline -y`） |
| 在线搜索 | Rust `reqwest` 打 skills.sh 接口（CLI 的 `find` 是交互式的，GUI 用不了） |
| 扫描已装状态 | Rust 直接读文件系统 |
| 建链 / 断链 / 复制 | Rust |
| 迁移散落实体 | Rust（仅用户逐条点按触发） |

### 获取为什么用暂存目录

```
临时暂存目录 → npx skills add <pkg> --skill <s> -a cline -y   （项目级，不带 -g）
             → 实体出现在 <staging>/.agents/skills/<name>
             → 移入 ~/.skills-store/<name>，读 skills-lock.json 写进 manifest
             → 删除暂存目录
```

不带 `-g` 跑在空目录里，**用户 HOME 下不会有任何写入**（已实测验证）。

`-a cline` 不是随手选的：cline 的项目级目录恰好是 `.agents/skills`，属于 CLI 内部所谓的 *universal agent*，实体会实打实落在那里。换成 claude-code 这类非 universal 的，落点会变成 `.claude/skills`，落点自检就白写了。判据见 `core/agents.rs::is_universal`。

### 仓库为什么不设在 `~/.agents/skills`

那是 Cline / Zed / Warp / Dexto 等 agent 的**全局** skill 目录，不是中立仓库。库设在那里意味着入库即对这些 agent 生效，且无法单独关闭。所以默认用 `~/.skills-store`，所有 agent 目录（含 `~/.agents/skills`）一视同仁地当作可独立开关的普通目标。

## 已知上游问题

`npx skills add <repo>` 对同一个仓库的返回并不稳定——实测连跑三次分别报出 4 个 / 9 个 / 9 个 skill，偶尔会声称目标 skill「not found」。我们管不了上游，能管的是它抽风时不弄丢用户的东西：获取失败会在替换实体**之前**返回错误，库里已有的实体原封不动（`store::atomic_replace` 的三步换位 + 回滚保证了这一点）。

## 项目结构

```
src/                     React + TS 界面
  lib/api.ts             invoke 封装与类型
  lib/shell.tsx          导航 / 日志 / 提示 / 全局概览
  screens/               仓库 · 链接矩阵 · 发现 · 散落 skill · 设置
src-tauri/
  resources/agents.json     75 个 agent 的目录映射（构建期生成）
  tauri.linux.conf.json     Linux 的打包目标（合并到 tauri.conf.json 之上）
  src/commands.rs           Tauri 命令层
  src/core/
    platform.rs  唯一知道「跑在什么系统上」的地方：node 探测路径、登录 shell、建/删链
    agents.rs    注册表加载、路径展开、目标目录去重
    scan.rs      六种状态的判定
    link.rs      装 / 卸 / 切换方式 / 覆盖（含安全红线）
    store.rs     manifest 读写、原子替换
    acquire.rs   Node 解析、暂存获取、入库与升级
    migrate.rs   散落实体迁移
    registry.rs  skills.sh 搜索
scripts/gen-agents.mjs      从 skills CLI 的 dist 提取 agent 表
.github/workflows/ci.yml    ubuntu + macos 双平台测试，并在 ubuntu 上真打一次包
mockups/                    设计图工程（react-grab 效果图，非产品代码）
```

## 参与开发

```bash
npm install
npm run gen:agents      # 从 skills CLI 提取 75 个 agent 目录映射
npm run tauri dev
```

跑测试：

```bash
cargo test --manifest-path src-tauri/Cargo.toml              # 单元 + 离线 e2e
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored # 联网的搜索与入库
```

打包细节、代码签名、版本号要改的三处地方、GUI 启动的 PATH 坑、以及手工验证 GUI 时的隔离陷阱，都在 **[CONTRIBUTING.md](CONTRIBUTING.md)**。提 PR 前建议先扫一眼那份文档里的「约定」一节。

Issue 和 PR 都欢迎。报 bug 时请附上操作系统、是从终端还是从访达/桌面项启动的，以及设置页里「Node 运行时」那一行的内容——这三样能解决掉大半问题。

## 平台支持

| 平台 | 状态 |
|---|---|
| macOS | ✅ 已支持（Apple Silicon 与 Intel，可打通用包） |
| Linux | ✅ 已支持（deb / AppImage，CI 每次都会真打一次） |
| Windows | ❌ 尚未支持。核心逻辑走 `std::os::unix`，需要把软链接换成目录 junction；改动面已收敛在 `core/platform.rs` 一个文件里 |

## License

[MIT](LICENSE) © 王家薪
