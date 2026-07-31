//! 端到端验收：走 PLAN.md 第八节的全部步骤。
//!
//! 全程锚定在临时目录构造的隔离 HOME 上，**绝不触碰真实的 ~/.claude、~/.codex 等目录**。
//! 唯一用到真实 HOME 的地方是定位 npx 缓存里的 skills CLI —— 那是机器级的只读资源。
//!
//! 联网的两步（搜索、入库）打了 `#[ignore]`，因为它们依赖 skills.sh 与 GitHub 可达，
//! 不该让离线环境下的 `cargo test` 变红。验收时用 `--ignored` 显式跑。

use skill_manager_lib::core::{
    acquire::{self, Runner},
    agents::{global_targets, project_targets, Registry},
    hash::hash_dir,
    link,
    migrate,
    paths::EnvDirs,
    scan::{self, EntryKind},
    store::{InstallMode, Store},
};
use std::path::{Path, PathBuf};

const AGENTS_JSON: &str = include_str!("../resources/agents.json");
const PKG: &str = "vercel-labs/agent-skills";
const SKILL: &str = "vercel-composition-patterns";

struct World {
    _t: tempfile::TempDir,
    home: PathBuf,
    env: EnvDirs,
    store: Store,
    project: PathBuf,
}

/// 造一个隔离的 HOME：装上 claude-code 与 codex，外加一个项目目录。
fn world() -> World {
    let t = tempfile::Builder::new().prefix("sm-e2e-").tempdir().unwrap();
    let home = t.path().join("home");
    for d in [".claude/skills", ".codex/skills", ".cursor"] {
        std::fs::create_dir_all(home.join(d)).unwrap();
    }
    let project = t.path().join("proj");
    std::fs::create_dir_all(project.join(".claude/skills")).unwrap();
    std::fs::create_dir_all(project.join(".agents/skills")).unwrap();

    let env = EnvDirs::with_home(home.clone());
    let store = Store::new(t.path().join("store"));
    store.init().unwrap();
    World { _t: t, home, env, store, project }
}

/// 不联网时用它伪造一次「入库」，等价于 acquire 成功后的状态。
fn seed(w: &World, name: &str, body: &str) {
    let d = w.store.entity(name);
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("SKILL.md"), format!("---\nname: {name}\n---\n{body}")).unwrap();
    let mut m = w.store.load_manifest();
    m.skills.insert(
        name.into(),
        skill_manager_lib::core::store::SkillMeta {
            source: Some("owner/repo".into()),
            computed_hash: Some(hash_dir(&d).unwrap()),
            ..Default::default()
        },
    );
    w.store.save_manifest(&m).unwrap();
}

fn no_pollution(home: &Path, name: &str) {
    let hit = walkdir::WalkDir::new(home)
        .into_iter()
        .filter_map(|e| e.ok())
        .find(|e| e.file_name() == name);
    assert!(hit.is_none(), "隔离 HOME 下不该出现 {name}，却找到了 {hit:?}");
}

/* ---------------- 步骤 1：目录识别 ---------------- */

#[test]
fn step1_detects_installed_agents_in_the_isolated_home() {
    let w = world();
    let reg = Registry::load(AGENTS_JSON, &w.env).unwrap();

    let g: Vec<String> = global_targets(&reg, &w.env).iter().map(|t| t.label.clone()).collect();
    assert!(g.contains(&"~/.claude/skills".to_string()), "{g:?}");
    assert!(g.contains(&"~/.codex/skills".to_string()), "{g:?}");
    // ~/.gemini 没建，就不该冒出这一列
    assert!(!g.contains(&"~/.gemini/skills".to_string()), "{g:?}");

    let p: Vec<String> = project_targets(&reg, &w.project).iter().map(|t| t.label.clone()).collect();
    // 项目级下 codex 走 .agents/skills，与其他 universal agent 合并成一列
    assert!(p.contains(&".claude/skills".to_string()), "{p:?}");
    assert!(p.contains(&".agents/skills".to_string()), "{p:?}");
    assert_eq!(p.len(), p.iter().collect::<std::collections::HashSet<_>>().len(), "列必须去重");
}

/* ---------------- 步骤 2 & 3：联网搜索与入库 ---------------- */

#[test]
#[ignore = "需要联网：skills.sh"]
fn step2_search_returns_real_results() {
    let hits = tokio::runtime::Runtime::new()
        .unwrap()
        .block_on(skill_manager_lib::core::registry::search("react", None))
        .expect("skills.sh 搜索失败");
    assert!(!hits.is_empty(), "搜 react 不该一个结果都没有");
    assert!(hits.iter().all(|h| h.pkg.contains('/')), "pkg 必须是 owner/repo 形态");
}

#[test]
#[ignore = "需要联网：GitHub + npx skills"]
fn step3_acquire_lands_in_store_without_touching_home() {
    let w = world();
    // Runner 用真实 HOME 定位 npx 缓存；写入的目标全在隔离目录里
    let runner = Runner::new(None, &EnvDirs::from_env()).expect("找不到 node");

    let r = acquire::acquire(&runner, &w.store, PKG, Some(SKILL), &|l| println!("{l}"))
        .expect("入库失败");

    assert_eq!(r.name, SKILL);
    assert!(w.store.entity(SKILL).join("SKILL.md").is_file(), "实体没落到仓库里");

    let m = w.store.load_manifest();
    let meta = &m.skills[SKILL];
    assert_eq!(meta.source.as_deref(), Some(PKG));
    assert!(meta.computed_hash.is_some(), "manifest 里必须有 computedHash，否则无法判断更新");

    no_pollution(&w.home, SKILL);
}

/// 刚入库就检查更新，hash 没变时必须报「已是最新」而不是重复替换实体。
///
/// 这里同时守住一条更重要的不变量：**获取失败绝不能损坏库里已有的实体**。
/// 实测发现 `skills add` 对同一个仓库的返回并不稳定——连跑三次分别报出
/// 4 个 / 9 个 / 9 个 skill，偶尔会声称目标 skill「not found」。
/// 这是上游的毛病，我们管不了；能管的是它抽风时我们不能把用户的东西弄丢。
#[test]
#[ignore = "需要联网：GitHub + npx skills"]
fn step7_update_reports_no_change_and_never_damages_the_entity_on_failure() {
    let w = world();
    let runner = Runner::new(None, &EnvDirs::from_env()).expect("找不到 node");
    acquire::acquire(&runner, &w.store, PKG, Some(SKILL), &|_| {}).expect("入库失败");

    let before = hash_dir(&w.store.entity(SKILL)).unwrap();

    match acquire::update_one(&runner, &w.store, SKILL, &|l| println!("{l}")) {
        Ok(r) => {
            assert!(!r.changed, "内容没变却报了更新：{}", r.message);
            assert_eq!(r.message, "已是最新");
        }
        Err(e) => {
            // 上游抽风了。允许失败，但必须是干净的失败。
            println!("（上游返回不稳定，本次获取失败：{e}）");
        }
    }
    assert_eq!(
        hash_dir(&w.store.entity(SKILL)).unwrap(),
        before,
        "无论更新成功与否，实体都不该被动过"
    );
    assert!(w.store.entity(SKILL).join("SKILL.md").is_file(), "实体必须完好");
}

/* ---------------- 步骤 4：软链接装卸 ---------------- */

#[test]
fn step4_symlink_install_then_remove() {
    let w = world();
    seed(&w, "demo", "v1");
    let dir = w.home.join(".claude/skills");
    let mut m = w.store.load_manifest();

    link::install(&w.store, "demo", &dir, InstallMode::Symlink, &mut m).unwrap();
    let link_path = dir.join("demo");
    let meta = std::fs::symlink_metadata(&link_path).unwrap();
    assert!(meta.file_type().is_symlink());
    let target = std::fs::read_link(&link_path).unwrap();
    assert!(target.is_absolute(), "必须是指向库的绝对路径，得到 {target:?}");
    assert_eq!(target, w.store.entity("demo"));

    link::uninstall(&w.store, "demo", &dir, &mut m).unwrap();
    assert!(std::fs::symlink_metadata(&link_path).is_err(), "软链接该没了");
    assert!(w.store.entity("demo").join("SKILL.md").is_file(), "实体必须还在");
}

/// 库里的 skill 允许是一条指向库外的软链接——用户把自己维护的 skill 目录
/// 「引用」进库，改源码即刻生效，不必每次重新入库。
///
/// 这种实体一直能在仓库列表里正常显示，但矩阵里的每一格都被判成「指向库外」，
/// 于是链接和复制按下去看着毫无反应（实际是删了重建，状态照旧）。
/// 这里按用户的实际路径走一遍：库外的目录 → 引用进库 → 全局与项目两个作用域各装一次。
#[test]
fn a_skill_referenced_into_the_store_by_symlink_installs_like_any_other() {
    let w = world();
    // 用户自己维护的 skill，放在库外
    let source = w._t.path().join("my-skills/handwritten");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::write(source.join("SKILL.md"), "---\nname: handwritten\n---\nv1").unwrap();
    std::os::unix::fs::symlink(&source, w.store.entity("handwritten")).unwrap();

    // 仓库列表里就是一个普通 skill
    let listed = w.store.list().unwrap();
    assert!(listed.iter().any(|s| s.name == "handwritten"), "{listed:?}");

    let global = w.home.join(".claude/skills");
    let proj = w.project.join(".agents/skills");
    let mut m = w.store.load_manifest();

    link::install(&w.store, "handwritten", &global, InstallMode::Symlink, &mut m).unwrap();
    link::install(&w.store, "handwritten", &proj, InstallMode::Copy, &mut m).unwrap();

    // 矩阵上看到的必须是「已链接」「已复制」，而不是「指向库外」
    assert_eq!(
        scan::classify(&global.join("handwritten"), &w.store, &m).unwrap(),
        EntryKind::Managed
    );
    assert_eq!(scan::classify(&proj.join("handwritten"), &w.store, &m).unwrap(), EntryKind::Copied);

    // 仓库页的「已链接位置」要认得这两处，否则删除时不会提示清理
    let refs = scan::backrefs("handwritten", &[global.clone(), proj.clone()], &w.store, &m);
    assert_eq!(refs.len(), 2, "反查漏了引用式实体的安装点：{refs:?}");

    // 改源码 → 软链接那一侧立刻生效
    std::fs::write(source.join("SKILL.md"), "---\nname: handwritten\n---\nv2").unwrap();
    assert!(std::fs::read_to_string(global.join("handwritten/SKILL.md")).unwrap().contains("v2"));

    // 卸载只动安装点，库里的引用和库外的源码都不能碰
    link::uninstall(&w.store, "handwritten", &global, &mut m).unwrap();
    assert!(std::fs::symlink_metadata(global.join("handwritten")).is_err());
    assert!(std::fs::symlink_metadata(w.store.entity("handwritten")).is_ok(), "库内引用被删了");
    assert!(source.join("SKILL.md").is_file(), "库外的源码被删了");
}

/* ---------------- 步骤 4b：复制安装、分叉、覆盖 ---------------- */

#[test]
fn step4b_copy_install_diverges_on_edit_and_recovers_via_overwrite() {
    let w = world();
    seed(&w, "demo", "v1");
    let dir = w.home.join(".codex/skills");
    let mut m = w.store.load_manifest();

    // 复制安装：目标是真实目录副本，不是软链接
    link::install(&w.store, "demo", &dir, InstallMode::Copy, &mut m).unwrap();
    let copy = dir.join("demo");
    assert!(!std::fs::symlink_metadata(&copy).unwrap().file_type().is_symlink());
    assert!(m.copy_record("demo", &dir).unwrap().copied_hash.is_some(), "manifest 要有 copiedHash");
    assert_eq!(scan::classify(&copy, &w.store, &m).unwrap(), EntryKind::Copied);

    // 手工改副本 → 分叉
    std::fs::write(copy.join("SKILL.md"), "本地改过的内容").unwrap();
    assert_eq!(scan::classify(&copy, &w.store, &m).unwrap(), EntryKind::Diverged);

    // 分叉时切换方式必须报错，且不能碰本地改动
    let err = link::switch_mode(&w.store, "demo", &dir, InstallMode::Symlink, &mut m).unwrap_err();
    assert!(err.to_string().contains("不一致"), "错误信息要说清为什么不让切：{err}");
    assert_eq!(std::fs::read_to_string(copy.join("SKILL.md")).unwrap(), "本地改过的内容");

    // 用仓库版本覆盖 → 回到普通 Copied，此时才允许切换
    link::overwrite_copy(&w.store, "demo", &dir, &mut m).unwrap();
    assert_eq!(scan::classify(&copy, &w.store, &m).unwrap(), EntryKind::Copied);
    link::switch_mode(&w.store, "demo", &dir, InstallMode::Symlink, &mut m).unwrap();
    assert!(std::fs::symlink_metadata(&copy).unwrap().file_type().is_symlink());
}

#[test]
fn step4b_store_upgrade_marks_copies_diverged_but_symlinks_follow() {
    let w = world();
    seed(&w, "demo", "v1");
    let linked = w.home.join(".claude/skills");
    let copied = w.home.join(".codex/skills");
    let mut m = w.store.load_manifest();
    link::install(&w.store, "demo", &linked, InstallMode::Symlink, &mut m).unwrap();
    link::install(&w.store, "demo", &copied, InstallMode::Copy, &mut m).unwrap();

    // 升级：原地换掉库里的实体
    let fresh = w._t.path().join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    std::fs::write(fresh.join("SKILL.md"), "v2").unwrap();
    w.store.atomic_replace("demo", &fresh).unwrap();

    assert_eq!(
        std::fs::read_to_string(linked.join("demo/SKILL.md")).unwrap(),
        "v2",
        "软链接指向路径不变，升级应当自动生效"
    );
    assert_eq!(
        scan::classify(&copied.join("demo"), &w.store, &m).unwrap(),
        EntryKind::Diverged,
        "副本停在旧版，必须被如实标成分叉，而不是被偷偷覆盖"
    );
}

/* ---------------- 步骤 5：项目作用域 ---------------- */

#[test]
fn step5_project_scope_install() {
    let w = world();
    seed(&w, "demo", "v1");
    let mut m = w.store.load_manifest();
    let dir = w.project.join(".claude/skills");

    link::install(&w.store, "demo", &dir, InstallMode::Symlink, &mut m).unwrap();
    assert_eq!(std::fs::read_link(dir.join("demo")).unwrap(), w.store.entity("demo"));

    // 项目里常用复制，便于随 git 一起提交
    let agents_dir = w.project.join(".agents/skills");
    link::install(&w.store, "demo", &agents_dir, InstallMode::Copy, &mut m).unwrap();
    assert_eq!(scan::classify(&agents_dir.join("demo"), &w.store, &m).unwrap(), EntryKind::Copied);
}

/* ---------------- 步骤 6：散落检测与迁移 ---------------- */

#[test]
fn step6_scattered_entity_is_detected_then_migrated_with_backfill() {
    let w = world();
    let dir = w.home.join(".claude/skills");
    let fake = dir.join("fake-skill");
    std::fs::create_dir_all(&fake).unwrap();
    std::fs::write(fake.join("SKILL.md"), "用户手工放的").unwrap();

    let m0 = w.store.load_manifest();
    let found = scan::scan_target(&dir, &w.store, &m0).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].kind, EntryKind::Unmanaged, "无记录的真实目录必须判为迁移候选");

    let backups = w._t.path().join("backups");
    let mut m = w.store.load_manifest();
    let r = migrate::migrate(&w.store, &fake, "fake-skill", true, Some(&backups), &mut m).unwrap();

    assert!(r.backfilled);
    assert!(w.store.entity("fake-skill").join("SKILL.md").is_file(), "实体应已入库");
    assert!(std::fs::symlink_metadata(&fake).unwrap().file_type().is_symlink(), "原位置应变软链接");
    assert_eq!(std::fs::read_to_string(fake.join("SKILL.md")).unwrap(), "用户手工放的");
    assert!(PathBuf::from(r.backup.unwrap()).join("SKILL.md").is_file(), "备份应存在");

    // 迁移后重扫，它已经是 Managed，不再出现在散落列表里
    let after = scan::scan_target(&dir, &w.store, &w.store.load_manifest()).unwrap();
    assert_eq!(after[0].kind, EntryKind::Managed);
}

#[test]
fn step6_conflict_cell_refuses_install_and_points_at_migration() {
    let w = world();
    seed(&w, "squat", "库里的");
    let dir = w.home.join(".claude/skills");
    let squatter = dir.join("squat");
    std::fs::create_dir_all(&squatter).unwrap();
    std::fs::write(squatter.join("SKILL.md"), "用户的，别动").unwrap();

    let mut m = w.store.load_manifest();
    let err = link::install(&w.store, "squat", &dir, InstallMode::Symlink, &mut m).unwrap_err();
    assert!(err.to_string().contains("散落"), "报错要告诉用户去哪解决：{err}");
    assert_eq!(std::fs::read_to_string(squatter.join("SKILL.md")).unwrap(), "用户的，别动");
}

/* ---------------- 步骤 8：删除与反向引用 ---------------- */

#[test]
fn step8_delete_lists_backrefs_and_cleans_them_up() {
    let w = world();
    seed(&w, "demo", "v1");
    let a = w.home.join(".claude/skills");
    let b = w.home.join(".codex/skills");
    let mut m = w.store.load_manifest();
    link::install(&w.store, "demo", &a, InstallMode::Symlink, &mut m).unwrap();
    link::install(&w.store, "demo", &b, InstallMode::Copy, &mut m).unwrap();
    w.store.save_manifest(&m).unwrap();

    let refs = scan::backrefs("demo", &[a.clone(), b.clone()], &w.store, &m);
    assert_eq!(refs.len(), 2, "删除前必须能列出全部引用");

    acquire::delete_from_store(&w.store, "demo", &[a.clone(), b.clone()], &mut m).unwrap();
    assert!(!w.store.entity("demo").exists());
    assert!(std::fs::symlink_metadata(a.join("demo")).is_err(), "不能留下失效链接");
    assert!(std::fs::symlink_metadata(b.join("demo")).is_err(), "副本也要清掉");
    assert!(!m.skills.contains_key("demo") && !m.installs.contains_key("demo"), "账本要清干净");
}

/* ---------------- 失效链接清理 ---------------- */

#[test]
fn dangling_links_are_listed_and_cleaned() {
    let w = world();
    let dir = w.home.join(".cursor/skills");
    std::fs::create_dir_all(&dir).unwrap();
    std::os::unix::fs::symlink(w.store.entity("gone"), dir.join("legacy")).unwrap();

    let m = w.store.load_manifest();
    let found = scan::scan_target(&dir, &w.store, &m).unwrap();
    assert_eq!(found[0].kind, EntryKind::Dangling);

    assert_eq!(link::clean_dangling(&dir, &w.store, &m).unwrap(), 1);
    assert!(std::fs::symlink_metadata(dir.join("legacy")).is_err());
}

/* ---------------- 批量矩阵：一格失败不拖垮其余 ---------------- */

#[test]
fn a_failing_cell_does_not_abort_the_rest_of_the_batch() {
    let w = world();
    seed(&w, "ok1", "a");
    seed(&w, "ok2", "b");
    seed(&w, "blocked", "c");
    let dir = w.home.join(".claude/skills");
    // 给 blocked 摆一个真实目录占位，它一定会失败
    std::fs::create_dir_all(dir.join("blocked")).unwrap();

    let mut m = w.store.load_manifest();
    let results: Vec<bool> = ["ok1", "blocked", "ok2"]
        .iter()
        .map(|n| link::install(&w.store, n, &dir, InstallMode::Symlink, &mut m).is_ok())
        .collect();

    assert_eq!(results, vec![true, false, true], "中间一格失败不该影响后面的");
    assert!(std::fs::symlink_metadata(dir.join("ok2")).is_ok());
}
