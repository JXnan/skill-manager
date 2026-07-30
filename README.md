# Skill Manager

集中管理 AI agent 的 skill：所有实体存放在一个中立仓库，再以**软链接**或**复制**两种方式装到各 agent 目录。

macOS 桌面应用，Rust 内核 + Tauri 2 界面。

## 为什么需要它

75 种 agent 各有各的 skill 目录（`~/.claude/skills`、`~/.codex/skills`、`~/.cursor/skills`…），每种还额外区分全局与项目级。`npx skills` 能装，但装完实体散落各处——升级要一个一个来，同一个 skill 想给三个 agent 用就得存三份，哪个目录里放了什么全靠记。

这个工具把实体收进一个仓库，其余目录只放指向它的软链接。升级时原地换掉仓库里的实体，所有 agent 立刻生效。

## 职责边界

**联网获取与版本比对交给 `npx skills`，不重复造。** 本地扫描、建链、库管理由 Rust 自己做——CLI 冷启要 3 秒，而直接扫盘只要毫秒级，读路径不该走子进程。

| 操作 | 实现方 |
|---|---|
| 入库 / 升级获取 | `npx skills`（暂存目录内 `add … -a cline -y`） |
| 在线搜索 | Rust `reqwest` 打 skills.sh 接口（CLI 的 `find` 是交互式的，GUI 用不了） |
| 扫描已装状态 | Rust 直接读文件系统 |
| 建链 / 断链 / 复制 | Rust |
| 迁移散落实体 | Rust（仅用户逐条点按触发） |

## 获取为什么用暂存目录

```
临时暂存目录 → npx skills add <pkg> --skill <s> -a cline -y   （项目级，不带 -g）
             → 实体出现在 <staging>/.agents/skills/<name>
             → 移入 ~/.skills-store/<name>，读 skills-lock.json 写进 manifest
             → 删除暂存目录
```

不带 `-g` 跑在空目录里，**用户 HOME 下不会有任何写入**（已实测验证）。

`-a cline` 不是随手选的：cline 的项目级目录恰好是 `.agents/skills`，属于 CLI 内部所谓的 *universal agent*，实体会实打实落在那里。换成 claude-code 这类非 universal 的，落点会变成 `.claude/skills`，落点自检就白写了。判据见 `core/agents.rs::is_universal`。

## 仓库为什么不设在 `~/.agents/skills`

那是 Cline / Zed / Warp / Dexto 等 agent 的**全局** skill 目录，不是中立仓库。库设在那里意味着入库即对这些 agent 生效，且无法单独关闭。所以默认用 `~/.skills-store`，所有 agent 目录（含 `~/.agents/skills`）一视同仁地当作可独立开关的普通目标。

## 两种安装方式

- **软链接**：目标目录下放一个指向仓库的绝对路径软链接。仓库一升级，所有目标立即生效。
- **复制**：放一份独立副本。适合副本要随项目提交 git、或个别 agent 不跟随符号链接的场景。

副本不会跟随升级，所以升级后所有 copy 安装点都会变成**已分叉**。这是符合预期的，界面会如实标出并提供「用仓库版本覆盖本地」，**不会偷偷替用户覆盖**。分叉状态下禁止切换安装方式——切换必然要覆盖其中一边，会丢改动。

复制安装必须记账（`manifest.json` 的 `installs`）：软链接靠 `readlink` 就能反查，但复制出去的副本在文件系统里和用户自己放的目录长得一模一样，没有账本就分不清「本工具装的副本」和「散落的未纳管实体」。

## 六种条目状态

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

## 开发

```bash
npm install
npm run gen:agents      # 从 skills CLI 提取 75 个 agent 目录映射
npm run tauri dev
```

### 打包成 dmg

```bash
npm run tauri build
```

一条命令就够了，`.app` 和 `.dmg` 会一起产出：

```
src-tauri/target/release/bundle/
├── macos/Skill Manager.app
└── dmg/Skill Manager_0.1.0_aarch64.dmg
```

首次打包大约八分钟（release 开了 LTO），之后增量快得多。只要 `.app` 不要 `.dmg`：

```bash
npm run tauri build -- -b app
```

> 经 `npm run` 传参给 tauri 时，`--` 不能省——少了它 npm 会把后面的参数自己吞掉。

打包目标由 `bundle.targets: "all"` 按当前平台自动选择：macOS 出 dmg + app，Linux 出 deb + AppImage（见下）。

**产出的是当前机器架构的包。** 本机是 Apple Silicon 就只有 `aarch64`，Intel Mac 装不上。要一个通用包：

```bash
rustup target add x86_64-apple-darwin      # 只需一次
npm run tauri build -- --target universal-apple-darwin
```

注意通用包**换了一棵输出目录**，不在 `target/release/` 下：

```
src-tauri/target/universal-apple-darwin/release/bundle/
└── dmg/Skill Manager_0.1.0_universal.dmg
```

`lipo -info` 可以确认里面确实是 `x86_64 arm64` 两份。代价是 dmg 从 3.1 MB 涨到 5.1 MB，构建时间大致翻倍。

改版本号要改**三处**，它们各管一摊，不同步会出现装上去显示旧版本这种事：

| 文件 | 作用 |
|---|---|
| `src-tauri/tauri.conf.json` 的 `version` | dmg 文件名、`.app` 的 Info.plist |
| `package.json` 的 `version` | 前端包版本 |
| `src-tauri/Cargo.toml` 的 `version` | 设置页「关于」里显示的版本（`env!("CARGO_PKG_VERSION")`） |

图标不需要每次生成。要换图标就重跑一次：

```bash
node scripts/gen-icon.mjs                    # 画出 1024×1024 源图
npx tauri icon src-tauri/icon-source.png     # 切成各尺寸
rm -rf src-tauri/icons/android src-tauri/icons/ios   # 桌面端用不上
```

### 在 Linux 上打包

先装系统依赖，Tauri 在 Linux 上依赖 WebKitGTK，缺了连链接都过不去：

```bash
# Debian / Ubuntu
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev

# Fedora
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file \
  libappindicator-gtk3-devel librsvg2-devel libxdo-devel
sudo dnf group install "C Development Tools and Libraries"

# Arch
sudo pacman -S webkit2gtk-4.1 base-devel curl wget file openssl \
  appmenu-gtk-module libappindicator-gtk3 librsvg xdotool
```

然后同样一条 `npm run tauri build`，产出：

```
src-tauri/target/release/bundle/
├── deb/Skill Manager_0.1.0_amd64.deb
└── appimage/Skill Manager_0.1.0_amd64.AppImage
```

Linux 的目标在 `src-tauri/tauri.linux.conf.json` 里限定为 deb + AppImage。**刻意不含 rpm**——rpm 打包需要 `rpmbuild`，Debian/Ubuntu 上一般没装，放进去会让构建直接失败。要 rpm 就往那个文件的 `targets` 里加一条，并确保装了 `rpm` 包。

> **NVIDIA 显卡上白屏**：部分驱动与 WebKit 的合成器冲突，启动前设 `WEBKIT_DISABLE_COMPOSITING_MODE=1` 即可。这是 WebKitGTK 的老问题，不是本应用特有的。

Linux 上不存在 macOS 那套 Gatekeeper 拦截，deb / AppImage 直接可用。

### 关于签名：给别人用之前先看这段

现在打出来的包**只有 ad-hoc 签名**（`codesign -dv` 会显示 `adhoc, linker-signed`），没有 Apple Developer ID。自己机器上跑没问题，但**别人下载后双击会被 Gatekeeper 拦下**，提示「已损坏，应移到废纸篓」——这不是包真的坏了，是 macOS 对未签名应用加了隔离属性。

对方可以自己解除，一条命令最省事：

```bash
xattr -dr com.apple.quarantine "/Applications/Skill Manager.app"
```

不想用命令行的话，走系统设置：先双击一次让它弹出拦截提示，然后到**系统设置 → 隐私与安全性**，往下拉会出现「仍要打开」。

> macOS 15 (Sequoia) 起，**右键 → 打开的老办法已经失效了**，Apple 把这条绕过路径去掉了。网上大量教程还停留在右键那一步，别照着试。

要免掉这个麻烦就得正经签名 + 公证，需要 99 美元/年的 Apple Developer 账号，然后在 `tauri.conf.json` 里配 `bundle.macOS.signingIdentity` 并设置 `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` 环境变量走公证。小范围自用不值当，直接告诉对方上面那条命令更省事。

### 打包后必做的一次验证

**从访达双击启动，不要在终端里跑。** 终端启动的进程继承了你的完整 PATH，而访达启动的只有 `/usr/bin:/bin:/usr/sbin:/sbin`——nvm 装的 node 在这里根本看不见。打开设置页，确认「Node 运行时」那一行是绿勾而不是红叉；再去发现页搜一个 skill 入库，确认真的能装进来。

这是最容易漏的一步：开发期一切正常，打包后到用户手上全线失败。原因见下面的 PATH 一节。

### 测试

```bash
cargo test --manifest-path src-tauri/Cargo.toml              # 单元 + 离线 e2e
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored # 联网的搜索与入库
```

e2e 全程锚定在临时目录构造的隔离 HOME 上，不触碰真实的 `~/.claude` 等目录。CI 里跑的就是不带 `--ignored` 的那条——联网的三个测试依赖上游，而上游返回本身不稳定（见「已知上游问题」），放进 CI 只会制造随机红叉。

> **想手工验证 GUI 时注意**：`env HOME=/tmp/xxx ./Skill\ Manager.app/Contents/MacOS/skill-manager` **不足以隔离**。
> 内核的 `EnvDirs::from_env()` 读的是 `HOME` 环境变量，但 Tauri 的 `app_config_dir()` 在 macOS 上走的是系统 API（`NSHomeDirectory`），**不认这个环境变量**。
> 结果是配置仍从真实 `~/Library/Application Support/dev.skillmanager.app/config.json` 读出来，而里面的 `storePath` 是绝对路径，会把仓库指回你真实的 `~/.skills-store`。
> 真要隔离，得连那份配置一起处理，或者干脆只信 `cargo test` 的 e2e——它不经过 Tauri，隔离是彻底的。

### GUI 启动的 PATH 坑

从访达启动的 `.app` 只继承最小 PATH（`/usr/bin:/bin:/usr/sbin:/sbin`），读不到 nvm 装的 node；Linux 上从桌面项启动同样可能读不到用户 shell 的配置。所以 `core/acquire.rs` 不指望 PATH，自己按 ①设置里手填 → ②`which` → ③各平台常见安装位置 → ④问登录 shell 的顺序找。

第 ③④ 步的平台差异在 `core/platform.rs` 里，那是全仓库唯一知道「当前跑在什么系统上」的地方。

**改完一定要从访达（或桌面项）双击验证，不能只在终端里跑 `tauri dev`**——终端进程继承了你的完整 PATH，第 ②步就命中了，后面两步根本走不到。

## 已知上游问题

`npx skills add <repo>` 对同一个仓库的返回并不稳定——实测连跑三次分别报出 4 个 / 9 个 / 9 个 skill，偶尔会声称目标 skill「not found」。我们管不了上游，能管的是它抽风时不弄丢用户的东西：获取失败会在替换实体**之前**返回错误，库里已有的实体原封不动（`store::atomic_replace` 的三步换位 + 回滚保证了这一点）。

## 结构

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

### 平台差异都收在一个文件里

`core/platform.rs` 之外的代码不写 `#[cfg]` 分支。理由是 `#[cfg]` 属于条件编译——在 macOS 上构建时另一个平台的分支根本不参与检查，漏掉一处编译器不会提醒你，要等推到目标平台才炸。

里面的函数把 `os` 和 `home` 当**参数**而不是直接读环境，所以 Linux 的路径推导能在 macOS 上被真实单测覆盖（`node_candidates(Os::Linux, …)`）。这是在一台 Mac 上能对 Linux 逻辑做的唯一实质验证，其余部分靠 CI。
