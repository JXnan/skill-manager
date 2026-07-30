use crate::core::error::{Error, IoContext, Result};
use crate::core::paths::EnvDirs;
use crate::core::store::{Manifest, SkillMeta, Store};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/* ------------------------------------------------------------------ *
 *  Node 解析
 * ------------------------------------------------------------------ */

/// 从访达启动的 .app 只继承最小 PATH（`/usr/bin:/bin:/usr/sbin:/sbin`），
/// 里面没有 nvm / Homebrew 的 node。这是 macOS GUI 应用最容易漏掉的坑：
/// 终端里 `npm run tauri dev` 一切正常，双击打包好的 .app 就全线失败。
/// 所以这里必须自己按顺序找，而不是指望 PATH。
pub fn resolve_node(configured: Option<&Path>, env: &EnvDirs) -> Option<PathBuf> {
    // ① 用户在设置里手填的路径最优先
    if let Some(p) = configured {
        if p.is_file() {
            return Some(p.to_path_buf());
        }
    }
    // ② PATH 里有就用（终端启动时通常命中）
    if let Ok(p) = which::which("node") {
        return Some(p);
    }
    // ③ 常见安装位置：nvm 各版本（取版本号最大的）、Homebrew、手工安装
    let mut candidates: Vec<PathBuf> = Vec::new();
    let nvm = env.home.join(".nvm/versions/node");
    if let Ok(rd) = std::fs::read_dir(&nvm) {
        let mut versions: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        versions.sort();
        candidates.extend(versions.into_iter().rev().map(|v| v.join("bin/node")));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
    candidates.push(PathBuf::from("/usr/local/bin/node"));
    if let Some(p) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(p);
    }
    // ④ 兜底：问一次登录 shell（能读到用户 .zshrc 里的 nvm 初始化）
    let out = Command::new("/bin/zsh").args(["-lic", "command -v node"]).output().ok()?;
    let p = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim().to_string());
    p.is_file().then_some(p)
}

/// 定位 npx 缓存里的 `skills/bin/cli.mjs`。命中后用 `node <path>` 直调，
/// 冷启从 ~3s 降到 ~45ms；找不到就回落 `npx -y skills`。
fn find_cached_cli(env: &EnvDirs) -> Option<PathBuf> {
    let root = env.home.join(".npm/_npx");
    let rd = std::fs::read_dir(&root).ok()?;
    for e in rd.filter_map(|e| e.ok()) {
        let p = e.path().join("node_modules/skills/bin/cli.mjs");
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub struct Runner {
    pub node: PathBuf,
    cli: Option<PathBuf>,
    npx: Option<PathBuf>,
}

impl Runner {
    pub fn new(configured: Option<&Path>, env: &EnvDirs) -> Result<Self> {
        let node = resolve_node(configured, env).ok_or(Error::NodeNotFound)?;
        // npx 与 node 同目录
        let npx = node.parent().map(|d| d.join("npx")).filter(|p| p.is_file());
        Ok(Self { cli: find_cached_cli(env), npx, node })
    }

    pub fn describe(&self) -> String {
        match &self.cli {
            Some(_) => format!("{}（npx 缓存命中，直调 cli.mjs）", self.node.display()),
            None => format!("{}（未命中 npx 缓存，将用 npx -y skills）", self.node.display()),
        }
    }

    fn command(&self, args: &[String]) -> Result<Command> {
        let mut c = match &self.cli {
            Some(cli) => {
                let mut c = Command::new(&self.node);
                c.arg(cli);
                c
            }
            None => {
                let npx = self.npx.clone().ok_or(Error::NodeNotFound)?;
                let mut c = Command::new(npx);
                c.args(["-y", "skills"]);
                c
            }
        };
        c.args(args);
        // node 自己要能被子进程找到（npx 会再 spawn node）
        if let Some(bin) = self.node.parent() {
            let path = std::env::var("PATH").unwrap_or_default();
            c.env("PATH", format!("{}:{}", bin.display(), path));
        }
        // CLI 会嗅探环境变量来自动选 agent（例如检测到 CLAUDECODE 就按 claude-code 装）。
        // 我们要的是确定性的 `-a cline`，所以把这些嗅探源清掉。
        for k in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CURSOR_TRACE_ID", "TERM_PROGRAM"] {
            c.env_remove(k);
        }
        c.env("NO_COLOR", "1").env("CI", "1");
        Ok(c)
    }

    /// 跑一条 skills 命令，stdout/stderr 逐行回调出去（供日志抽屉实时显示）。
    pub fn run(&self, args: &[String], cwd: &Path, log: &dyn Fn(String)) -> Result<()> {
        let mut cmd = self.command(args)?;
        cmd.current_dir(cwd).stdout(Stdio::piped()).stderr(Stdio::piped());
        log(format!("$ skills {}", args.join(" ")));

        let mut child = cmd.spawn().map_err(|e| Error::Cli(format!("启动失败：{e}")))?;
        let out = child.stdout.take().unwrap();
        let err = child.stderr.take().unwrap();

        let mut tail: Vec<String> = Vec::new();
        for line in BufReader::new(out).lines().map_while(|l| l.ok()) {
            let line = clean(&line);
            if line.is_empty() {
                continue;
            }
            tail.push(line.clone());
            log(format!("  {line}"));
        }
        for line in BufReader::new(err).lines().map_while(|l| l.ok()) {
            let line = clean(&line);
            if !line.is_empty() {
                tail.push(line.clone());
                log(format!("  {line}"));
            }
        }
        let status = child.wait()?;
        if !status.success() {
            let why = tail.iter().rev().take(4).cloned().collect::<Vec<_>>().join(" / ");
            return Err(Error::Cli(format!("退出码 {:?}：{why}", status.code())));
        }
        Ok(())
    }
}

/// CLI 输出里混着大量 spinner 转义序列与重画控制符，直接塞进日志会糊成一片。
fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            // 吃掉 CSI 序列直到字母结尾
            if chars.peek() == Some(&'[') {
                chars.next();
                for c in chars.by_ref() {
                    if c.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        if c == '\r' {
            out.clear();
            continue;
        }
        out.push(c);
    }
    // spinner 的中间帧没有信息量
    let t = out.trim();
    if t.contains("Fetching skills") || t.chars().all(|c| "│─╮╯├└●◇◒◐◓◑ ".contains(c)) {
        return String::new();
    }
    t.to_string()
}

/* ------------------------------------------------------------------ *
 *  暂存获取
 * ------------------------------------------------------------------ */

#[derive(Debug, Deserialize)]
struct LockEntry {
    source: Option<String>,
    #[serde(rename = "sourceType")]
    source_type: Option<String>,
    #[serde(rename = "skillPath")]
    skill_path: Option<String>,
    #[serde(rename = "computedHash")]
    computed_hash: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LockFile {
    #[serde(default)]
    skills: BTreeMap<String, LockEntry>,
}

pub struct Fetched {
    /// 暂存目录里的实体路径
    pub entity: PathBuf,
    pub name: String,
    pub meta: SkillMeta,
    /// 持有它就保住了暂存目录，drop 即清理
    _staging: tempfile::TempDir,
}

/// 在一个空的暂存目录里跑 `skills add`，把实体取到本地——**不碰用户 HOME**。
///
/// `-a cline` 不是随便选的：cline 的项目级目录恰好是 `.agents/skills`，
/// 属于 universal agent，因此实体会实打实落在 `<cwd>/.agents/skills/<name>`
/// 而不是被软链到别处。换成 claude-code 之类的非 universal agent，
/// 落点会变成 `.claude/skills`，下面的自检逻辑就白写了。改这里前先读 agents::is_universal。
pub fn fetch(runner: &Runner, pkg: &str, skill: Option<&str>, log: &dyn Fn(String)) -> Result<Fetched> {
    let staging = tempfile::Builder::new().prefix("skill-manager-staging-").tempdir()?;
    let cwd = staging.path();
    log(format!("↳ 暂存目录 {}", cwd.display()));

    let mut args = vec!["add".to_string(), pkg.to_string()];
    if let Some(s) = skill {
        args.push("--skill".into());
        args.push(s.to_string());
    }
    args.extend(["-a".to_string(), "cline".to_string(), "-y".to_string()]);
    runner.run(&args, cwd, log)?;

    let entity = locate_entity(cwd, skill)?;
    let name = entity.file_name().unwrap_or_default().to_string_lossy().into_owned();

    // 从项目级 lock 里取来源与 computedHash——这就是「有没有更新」的判据
    let mut meta = SkillMeta::default();
    if let Ok(text) = std::fs::read_to_string(cwd.join("skills-lock.json")) {
        if let Ok(lock) = serde_json::from_str::<LockFile>(&text) {
            if let Some(e) = lock.skills.get(&name).or_else(|| lock.skills.values().next()) {
                meta.source = e.source.clone();
                meta.source_type = e.source_type.clone();
                meta.skill_path = e.skill_path.clone();
                meta.computed_hash = e.computed_hash.clone();
            }
        }
    }
    if meta.source.is_none() {
        meta.source = Some(pkg.to_string());
    }
    Ok(Fetched { entity, name, meta, _staging: staging })
}

/// 落点自检，防 CLI 版本漂移。
///
/// 正常情况下实体在 `<cwd>/.agents/skills/<name>`（已对 skills@1.5.21 实测）。
/// 万一将来 CLI 改了布局，这里退化为全目录搜 SKILL.md，
/// 而不是直接报「获取失败」——多数情况下东西是取到了，只是换了地方。
fn locate_entity(cwd: &Path, want: Option<&str>) -> Result<PathBuf> {
    let expected = cwd.join(".agents/skills");
    if let Ok(rd) = std::fs::read_dir(&expected) {
        let mut dirs: Vec<PathBuf> = rd
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        dirs.sort();
        if let Some(w) = want {
            if let Some(hit) = dirs.iter().find(|p| p.file_name().map(|n| n == w).unwrap_or(false)) {
                return Ok(hit.clone());
            }
        }
        if let Some(first) = dirs.into_iter().next() {
            return Ok(first);
        }
    }
    // 兜底搜索
    for e in walkdir::WalkDir::new(cwd).max_depth(6).into_iter().filter_map(|e| e.ok()) {
        if e.file_name() == "SKILL.md" {
            if let Some(parent) = e.path().parent() {
                return Ok(parent.to_path_buf());
            }
        }
    }
    Err(Error::Cli(format!(
        "CLI 执行完了，但在暂存目录 {} 下找不到任何 SKILL.md。\
         skills CLI 的落点可能变了，请把上面的原始输出反馈给开发者",
        cwd.display()
    )))
}

/* ------------------------------------------------------------------ *
 *  入库 / 升级
 * ------------------------------------------------------------------ */

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcquireResult {
    pub name: String,
    pub source: Option<String>,
    pub hash: Option<String>,
}

pub fn acquire(
    runner: &Runner,
    store: &Store,
    pkg: &str,
    skill: Option<&str>,
    log: &dyn Fn(String),
) -> Result<AcquireResult> {
    store.init()?;
    let f = fetch(runner, pkg, skill, log)?;
    if store.has(&f.name) {
        return Err(Error::NameTaken(f.name));
    }
    log(format!("↳ 移入仓库 {}", store.entity(&f.name).display()));
    crate::core::store::copy_dir(&f.entity, &store.entity(&f.name)).ctx("移入仓库")?;

    let mut m = store.load_manifest();
    let mut meta = f.meta;
    meta.installed_at = Some(crate::core::store::now());
    meta.updated_at = Some(crate::core::store::today());
    let res = AcquireResult {
        name: f.name.clone(),
        source: meta.source.clone(),
        hash: meta.computed_hash.as_deref().map(crate::core::hash::short),
    };
    m.skills.insert(f.name.clone(), meta);
    store.save_manifest(&m)?;
    log(format!("✓ {} 已入库。注意：尚未链接到任何 agent，去矩阵配置后才生效", f.name));
    Ok(res)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateResult {
    pub name: String,
    pub changed: bool,
    pub message: String,
}

/// 单个 skill 的更新：暂存重装 → 比 computedHash → 有变化才原子替换。
///
/// 没有来源的 skill（本地迁移入库）无从更新，直接如实回报而不是假装成功。
pub fn update_one(
    runner: &Runner,
    store: &Store,
    name: &str,
    log: &dyn Fn(String),
) -> Result<UpdateResult> {
    let mut m = store.load_manifest();
    let Some(meta) = m.skills.get(name).cloned() else {
        return Ok(UpdateResult {
            name: name.into(),
            changed: false,
            message: "没有来源记录（本地迁移入库），无法检查更新".into(),
        });
    };
    let Some(source) = meta.source.clone() else {
        return Ok(UpdateResult {
            name: name.into(),
            changed: false,
            message: "没有来源记录（本地迁移入库），无法检查更新".into(),
        });
    };

    let f = fetch(runner, &source, Some(name), log)?;
    let old = meta.computed_hash.clone();
    let new = f.meta.computed_hash.clone();

    if new.is_some() && new == old {
        log(format!("✓ {name} 已是最新，无需更新"));
        return Ok(UpdateResult { name: name.into(), changed: false, message: "已是最新".into() });
    }

    log(format!("↳ 原地替换 {}（软链接指向不变，各 agent 自动生效）", store.entity(name).display()));
    store.atomic_replace(name, &f.entity)?;

    let mut fresh = f.meta;
    fresh.installed_at = meta.installed_at.clone();
    fresh.updated_at = Some(crate::core::store::today());
    m.skills.insert(name.to_string(), fresh);
    store.save_manifest(&m)?;

    let msg = format!(
        "已更新 {} → {}",
        old.as_deref().map(crate::core::hash::short).unwrap_or_else(|| "?".into()),
        new.as_deref().map(crate::core::hash::short).unwrap_or_else(|| "?".into())
    );
    log(format!("✓ {name} {msg}"));
    Ok(UpdateResult { name: name.into(), changed: true, message: msg })
}

/// 从库删除。反向引用必须先清干净，否则会在各 agent 目录里留下一堆失效链接。
pub fn delete_from_store(
    store: &Store,
    name: &str,
    also_unlink: &[PathBuf],
    manifest: &mut Manifest,
) -> Result<()> {
    for dir in also_unlink {
        crate::core::link::uninstall(store, name, dir, manifest)?;
    }
    let entity = store.entity(name);
    if entity.is_dir() {
        std::fs::remove_dir_all(&entity).ctx("删除库内实体")?;
    }
    manifest.skills.remove(name);
    manifest.installs.remove(name);
    store.save_manifest(manifest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_and_drops_spinner_frames() {
        assert_eq!(clean("\u{1b}[32m✓ done\u{1b}[0m"), "✓ done");
        assert_eq!(clean("◒  Fetching skills…"), "");
        assert_eq!(clean("│"), "");
        // \r 之前的内容是被重画覆盖掉的旧帧
        assert_eq!(clean("old frame\rnew"), "new");
    }

    #[test]
    fn locate_entity_prefers_the_documented_layout() {
        let t = tempfile::tempdir().unwrap();
        let want = t.path().join(".agents/skills/demo");
        std::fs::create_dir_all(&want).unwrap();
        std::fs::write(want.join("SKILL.md"), "x").unwrap();
        assert_eq!(locate_entity(t.path(), Some("demo")).unwrap(), want);
    }

    #[test]
    fn locate_entity_falls_back_when_cli_layout_changes() {
        // CLI 换了落点也要能救回来，而不是直接判失败
        let t = tempfile::tempdir().unwrap();
        let odd = t.path().join(".somewhere/else/demo");
        std::fs::create_dir_all(&odd).unwrap();
        std::fs::write(odd.join("SKILL.md"), "x").unwrap();
        assert_eq!(locate_entity(t.path(), Some("demo")).unwrap(), odd);
    }

    #[test]
    fn locate_entity_reports_clearly_when_nothing_was_fetched() {
        let t = tempfile::tempdir().unwrap();
        assert!(locate_entity(t.path(), None).is_err());
    }

    #[test]
    fn lock_file_parses_the_shape_we_verified_against_the_real_cli() {
        let lock = r#"{"version":1,"skills":{"vercel-composition-patterns":{
            "source":"vercel-labs/agent-skills","sourceType":"github",
            "skillPath":"skills/composition-patterns/SKILL.md",
            "computedHash":"575757e3e25761c8"}}}"#;
        let parsed: LockFile = serde_json::from_str(lock).unwrap();
        let e = &parsed.skills["vercel-composition-patterns"];
        assert_eq!(e.source.as_deref(), Some("vercel-labs/agent-skills"));
        assert_eq!(e.computed_hash.as_deref(), Some("575757e3e25761c8"));
    }

    #[test]
    fn delete_removes_entity_and_all_backrefs() {
        let t = tempfile::tempdir().unwrap();
        let store = Store::new(t.path().join("store"));
        store.init().unwrap();
        let e = store.entity("demo");
        std::fs::create_dir_all(&e).unwrap();
        std::fs::write(e.join("SKILL.md"), "v1").unwrap();

        let dir = t.path().join("target");
        let mut m = store.load_manifest();
        crate::core::link::install(&store, "demo", &dir, crate::core::store::InstallMode::Symlink, &mut m).unwrap();

        delete_from_store(&store, "demo", std::slice::from_ref(&dir), &mut m).unwrap();
        assert!(!store.entity("demo").exists());
        assert!(std::fs::symlink_metadata(dir.join("demo")).is_err(), "不能留下失效链接");
    }
}
