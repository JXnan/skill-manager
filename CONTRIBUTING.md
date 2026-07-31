# 参与开发

这份文档收的是**做这个项目会踩到的坑**，不是通用的 Git 礼仪。README 里放不下的打包、签名、验证细节全在这里。

- [开发环境](#开发环境)
- [测试](#测试)
- [约定](#约定)
- [打包](#打包)
- [在 Linux 上打包](#在-linux-上打包)
- [关于签名：给别人用之前先看这段](#关于签名给别人用之前先看这段)
- [打包后必做的一次验证](#打包后必做的一次验证)
- [GUI 启动的 PATH 坑](#gui-启动的-path-坑)

## 开发环境

需要 Node.js 与 Rust（≥ 1.77）。Linux 还需要先装[系统依赖](#在-linux-上打包)。

```bash
npm install
npm run gen:agents      # 从 skills CLI 提取 75 个 agent 目录映射
npm run tauri dev
```

`gen:agents` 只在 skills CLI 更新了 agent 列表时才需要重跑，生成结果 `src-tauri/resources/agents.json` 是提交进仓库的——它随版本走，不需要热更新，用 `include_str!` 编译进二进制可以少一处「文件找不到」的失败路径。

## 测试

```bash
cargo test --manifest-path src-tauri/Cargo.toml              # 单元 + 离线 e2e
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored # 联网的搜索与入库
cargo clippy --manifest-path src-tauri/Cargo.toml --lib --tests -- -D warnings
npx tsc -b                                                   # 前端类型检查
```

e2e 全程锚定在临时目录构造的隔离 HOME 上，不触碰真实的 `~/.claude` 等目录。CI 里跑的就是不带 `--ignored` 的那条——联网的三个测试依赖上游，而上游返回本身不稳定（见 README 的「已知上游问题」），放进 CI 只会制造随机红叉。

> **想手工验证 GUI 时注意**：`env HOME=/tmp/xxx ./Skill\ Manager.app/Contents/MacOS/skill-manager` **不足以隔离**。
>
> 内核的 `EnvDirs::from_env()` 读的是 `HOME` 环境变量，但 Tauri 的 `app_config_dir()` 在 macOS 上走的是系统 API（`NSHomeDirectory`），**不认这个环境变量**。结果是配置仍从真实 `~/Library/Application Support/dev.skillmanager.app/config.json` 读出来，而里面的 `storePath` 是绝对路径，会把仓库指回你真实的 `~/.skills-store`。
>
> 真要隔离，得连那份配置一起处理，或者干脆只信 `cargo test` 的 e2e——它不经过 Tauri，隔离是彻底的。

## 约定

**平台差异都收在一个文件里。** `core/platform.rs` 之外的代码不写 `#[cfg]` 分支。理由是 `#[cfg]` 属于条件编译——在 macOS 上构建时另一个平台的分支根本不参与检查，漏掉一处编译器不会提醒你，要等推到目标平台才炸。

里面的函数把 `os` 和 `home` 当**参数**而不是直接读环境，所以 Linux 的路径推导能在 macOS 上被真实单测覆盖（`node_candidates(Os::Linux, …)`）。这是在一台 Mac 上能对 Linux 逻辑做的唯一实质验证，其余部分靠 CI。

**碰到删除逻辑就加测试。** `core/scan.rs` 的六态判定是整个工具最要害的一步，后面所有删除动作都以它的结论为前提。改它之前先读 `link.rs` 里 `remove_link_only` / `remove_recorded_copy` 的注释，那两条是安全红线。

**测试要能真的失败。** 新增回归测试后，把修复临时回滚一次、确认测试确实变红再提交——不然很容易写出一条永远绿的断言。

## 打包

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

打包目标由 `bundle.targets: "all"` 按当前平台自动选择：macOS 出 dmg + app，Linux 出 deb + AppImage。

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

### 版本号要改三处

它们各管一摊，不同步会出现装上去显示旧版本这种事：

| 文件 | 作用 |
|---|---|
| `src-tauri/tauri.conf.json` 的 `version` | dmg 文件名、`.app` 的 Info.plist |
| `package.json` 的 `version` | 前端包版本 |
| `src-tauri/Cargo.toml` 的 `version` | 设置页「关于」里显示的版本（`env!("CARGO_PKG_VERSION")`） |

### 图标

不需要每次生成。要换图标就重跑一次：

```bash
node scripts/gen-icon.mjs                    # 画出 1024×1024 源图
npx tauri icon src-tauri/icon-source.png     # 切成各尺寸
rm -rf src-tauri/icons/android src-tauri/icons/ios   # 桌面端用不上
```

## 在 Linux 上打包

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

## 关于签名：给别人用之前先看这段

现在打出来的包**只有 ad-hoc 签名**（`codesign -dv` 会显示 `adhoc, linker-signed`），没有 Apple Developer ID。自己机器上跑没问题，但**别人下载后双击会被 Gatekeeper 拦下**，提示「已损坏，应移到废纸篓」——这不是包真的坏了，是 macOS 对未签名应用加了隔离属性。

对方可以自己解除，一条命令最省事：

```bash
xattr -dr com.apple.quarantine "/Applications/Skill Manager.app"
```

不想用命令行的话，走系统设置：先双击一次让它弹出拦截提示，然后到**系统设置 → 隐私与安全性**，往下拉会出现「仍要打开」。

> macOS 15 (Sequoia) 起，**右键 → 打开的老办法已经失效了**，Apple 把这条绕过路径去掉了。网上大量教程还停留在右键那一步，别照着试。

要免掉这个麻烦就得正经签名 + 公证，需要 99 美元/年的 Apple Developer 账号，然后在 `tauri.conf.json` 里配 `bundle.macOS.signingIdentity` 并设置 `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` 环境变量走公证。小范围自用不值当，直接告诉对方上面那条命令更省事。

## 打包后必做的一次验证

**从访达双击启动，不要在终端里跑。** 终端启动的进程继承了你的完整 PATH，而访达启动的只有 `/usr/bin:/bin:/usr/sbin:/sbin`——nvm 装的 node 在这里根本看不见。打开设置页，确认「Node 运行时」那一行是绿勾而不是红叉；再去发现页搜一个 skill 入库，确认真的能装进来。

这是最容易漏的一步：开发期一切正常，打包后到用户手上全线失败。原因见下。

## GUI 启动的 PATH 坑

从访达启动的 `.app` 只继承最小 PATH（`/usr/bin:/bin:/usr/sbin:/sbin`），读不到 nvm 装的 node；Linux 上从桌面项启动同样可能读不到用户 shell 的配置。所以 `core/acquire.rs` 不指望 PATH，自己按 ①设置里手填 → ②`which` → ③各平台常见安装位置 → ④问登录 shell 的顺序找。

第 ③④ 步的平台差异在 `core/platform.rs` 里，那是全仓库唯一知道「当前跑在什么系统上」的地方。

**改完一定要从访达（或桌面项）双击验证，不能只在终端里跑 `tauri dev`**——终端进程继承了你的完整 PATH，第 ②步就命中了，后面两步根本走不到。
