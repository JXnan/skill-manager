use crate::core::acquire::{self, AcquireResult, UpdateResult};
use crate::core::agents::{enabled_global_targets, enabled_project_targets};
use crate::core::error::{Error, Result};
use crate::core::link;
use crate::core::migrate;
use crate::core::registry::{self, RegistryHit};
use crate::core::scan::{self, EntryKind};
use crate::core::store::{InstallMode, SkillItem};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, State};

/// CLI 子进程的输出逐行推给前端的日志抽屉。
fn logger(app: &AppHandle) -> impl Fn(String) + '_ {
    move |line: String| {
        let _ = app.emit("cli-log", line);
    }
}

/* ------------------------------------------------------------------ *
 *  启动信息 / 设置
 * ------------------------------------------------------------------ */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    /// 展示形态（`~/.skills-store`）
    pub store_path: String,
    /// 绝对路径。「在访达中显示」这类要交给系统的地方必须用它——
    /// 拿展示形态去掉 `~` 会得到 `/.skills-store` 这种根本不存在的路径。
    pub store_full: String,
    pub store_exists: bool,
    pub node: Option<String>,
    pub node_desc: String,
    pub projects: Vec<String>,
    pub agent_count: usize,
    pub installed_agents: usize,
    pub cli_source: String,
    pub app_version: String,
    pub agents: Vec<AgentView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentView {
    pub id: String,
    pub display_name: String,
    pub project_dir: Option<String>,
    pub global_dir: Option<String>,
    pub installed: bool,
    pub enabled: bool,
}

/// 将注册表中的 Agent 转为设置页需要的展示数据。
///
/// 参数说明：
/// @param state 应用共享状态，提供注册表、当前配置和路径展示能力。
///
/// 返回值说明：
/// @returns 包含支持范围、安装检测结果和当前启用状态的 Agent 列表。
fn agent_views(state: &AppState) -> Vec<AgentView> {
    let enabled = state.cfg().managed_agents;
    state
        .registry
        .agents
        .iter()
        .map(|a| AgentView {
            id: a.id.clone(),
            display_name: a.display_name.clone(),
            project_dir: a.project_dir.clone(),
            global_dir: a.global_dir.as_ref().map(|p| state.env.display(p)),
            installed: a.installed,
            enabled: enabled.iter().any(|id| id == &a.id),
        })
        .collect()
}

#[tauri::command]
pub async fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap> {
    let cfg = state.cfg();
    let store = state.store();
    let runner = state.runner();
    Ok(Bootstrap {
        store_path: state.env.display(&store.root),
        store_full: store.root.to_string_lossy().into_owned(),
        store_exists: store.exists(),
        node: runner.as_ref().ok().map(|r| r.node.display().to_string()),
        node_desc: match &runner {
            Ok(r) => r.describe(),
            Err(e) => e.to_string(),
        },
        projects: cfg.projects.iter().map(|p| state.env.display(p)).collect(),
        agent_count: state.registry.agents.len(),
        installed_agents: state.registry.installed().count(),
        cli_source: state.registry.generated_from.clone(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        agents: agent_views(&state),
    })
}

#[tauri::command]
pub async fn init_store(state: State<'_, AppState>) -> Result<()> {
    state.store().init()
}

#[tauri::command]
pub async fn set_store_path(state: State<'_, AppState>, path: String) -> Result<()> {
    let mut cfg = state.cfg();
    cfg.store_path = state.env.resolve(&path);
    state.save_cfg(cfg)
}

#[tauri::command]
pub async fn set_node_path(state: State<'_, AppState>, path: Option<String>) -> Result<String> {
    let mut cfg = state.cfg();
    cfg.node_path = path.filter(|p| !p.trim().is_empty()).map(|p| state.env.resolve(&p));
    state.save_cfg(cfg)?;
    Ok(match state.runner() {
        Ok(r) => r.describe(),
        Err(e) => e.to_string(),
    })
}

/// 保存设置页选择的 Agent 管理范围，并过滤掉当前版本不认识的 ID。
///
/// 参数说明：
/// @param state 应用共享状态。
/// @param agent_ids 前端提交的 Agent 稳定 ID 列表。
///
/// 返回值说明：
/// @returns 保存后的完整 Agent 展示列表，供前端立即刷新选择状态。
#[tauri::command]
pub async fn set_managed_agents(
    state: State<'_, AppState>,
    agent_ids: Vec<String>,
) -> Result<Vec<AgentView>> {
    let requested: HashSet<String> = agent_ids.into_iter().collect();
    let mut cfg = state.cfg();
    // 按内置注册表顺序保存，避免配置文件因用户点击顺序产生无意义的抖动。
    cfg.managed_agents = state
        .registry
        .agents
        .iter()
        .filter(|a| requested.contains(&a.id))
        .map(|a| a.id.clone())
        .collect();
    state.save_cfg(cfg)?;
    Ok(agent_views(&state))
}

#[tauri::command]
pub async fn projects_add(state: State<'_, AppState>, path: String) -> Result<Vec<String>> {
    let mut cfg = state.cfg();
    let p = state.env.resolve(&path);
    if !p.is_dir() {
        return Err(Error::Other(format!("{} 不是一个目录", p.display())));
    }
    if !cfg.projects.contains(&p) {
        cfg.projects.push(p);
    }
    let out = cfg.projects.iter().map(|p| state.env.display(p)).collect();
    state.save_cfg(cfg)?;
    Ok(out)
}

#[tauri::command]
pub async fn projects_remove(state: State<'_, AppState>, path: String) -> Result<Vec<String>> {
    let mut cfg = state.cfg();
    let p = state.env.resolve(&path);
    cfg.projects.retain(|x| x != &p);
    let out = cfg.projects.iter().map(|p| state.env.display(p)).collect();
    state.save_cfg(cfg)?;
    Ok(out)
}

/// 项目里已存在几个 agent 目录（设置页每行的徽章）
#[tauri::command]
pub async fn project_dir_count(state: State<'_, AppState>, path: String) -> Result<usize> {
    let p = state.env.resolve(&path);
    let cfg = state.cfg();
    Ok(enabled_project_targets(&state.registry, &p, &cfg.managed_agents)
        .iter()
        .filter(|t| t.exists)
        .count())
}

/* ------------------------------------------------------------------ *
 *  仓库
 * ------------------------------------------------------------------ */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySkill {
    #[serde(flatten)]
    pub item: SkillItem,
    /// 所有引用它的位置（展示形态），软链接与副本都算
    pub links: Vec<String>,
}

#[tauri::command]
pub async fn list_store_skills(state: State<'_, AppState>) -> Result<Vec<LibrarySkill>> {
    let store = state.store();
    let manifest = store.load_manifest();
    let dirs = state.all_target_dirs();
    Ok(store
        .list()?
        .into_iter()
        .map(|item| {
            let links = scan::backrefs(&item.name, &dirs, &store, &manifest)
                .into_iter()
                .map(|(d, _)| state.env.display(&d))
                .collect();
            LibrarySkill { item, links }
        })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackRef {
    pub dir: String,
    pub kind: EntryKind,
}

#[tauri::command]
pub async fn list_backrefs(state: State<'_, AppState>, name: String) -> Result<Vec<BackRef>> {
    let store = state.store();
    let manifest = store.load_manifest();
    Ok(scan::backrefs(&name, &state.all_target_dirs(), &store, &manifest)
        .into_iter()
        .map(|(d, kind)| BackRef { dir: state.env.display(&d), kind })
        .collect())
}

#[tauri::command]
pub async fn delete_skill(
    state: State<'_, AppState>,
    name: String,
    also_unlink: bool,
) -> Result<()> {
    let store = state.require_store()?;
    let mut manifest = store.load_manifest();
    let dirs: Vec<PathBuf> = if also_unlink {
        scan::backrefs(&name, &state.all_target_dirs(), &store, &manifest)
            .into_iter()
            .map(|(d, _)| d)
            .collect()
    } else {
        vec![]
    };
    acquire::delete_from_store(&store, &name, &dirs, &mut manifest)
}

#[tauri::command]
pub async fn update_skill(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<UpdateResult> {
    let store = state.require_store()?;
    acquire::update_one(&state.runner()?, &store, &name, &logger(&app))
}

#[tauri::command]
pub async fn update_all(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<UpdateResult>> {
    let store = state.require_store()?;
    let runner = state.runner()?;
    let log = logger(&app);
    let mut out = Vec::new();
    for s in store.list()? {
        match acquire::update_one(&runner, &store, &s.name, &log) {
            Ok(r) => out.push(r),
            Err(e) => {
                log(format!("✗ {} 更新失败：{e}", s.name));
                out.push(UpdateResult { name: s.name, changed: false, message: e.to_string() });
            }
        }
    }
    let changed = out.iter().filter(|r| r.changed).count();
    log(format!("✓ 完成：{changed} 个已更新，{} 个无更新", out.len() - changed));
    Ok(out)
}

/* ------------------------------------------------------------------ *
 *  链接矩阵
 * ------------------------------------------------------------------ */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetView {
    pub dir: String,
    pub agents: Vec<String>,
    pub exists: bool,
    /// tip 里显示的完整路径
    pub full: String,
}

/// 矩阵里一格的状态。比内核的 EntryKind 少几种：
/// 界面上「指向库外」和「已失效」都归为 foreign（点一下就能由本工具接管），
/// 只有真实目录占位才是必须先去迁移的 conflict。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellView {
    pub skill: String,
    pub dir: String,
    pub kind: &'static str,
    pub note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixState {
    pub targets: Vec<TargetView>,
    pub cells: Vec<CellView>,
}

fn scope_targets(state: &AppState, scope: &str) -> Vec<crate::core::agents::TargetDir> {
    let enabled = state.cfg().managed_agents;
    if scope == "global" {
        enabled_global_targets(&state.registry, &state.env, &enabled)
    } else {
        enabled_project_targets(&state.registry, &state.env.resolve(scope), &enabled)
    }
}

#[tauri::command]
pub async fn matrix_state(state: State<'_, AppState>, scope: String) -> Result<MatrixState> {
    let store = state.store();
    let manifest = store.load_manifest();
    let targets = scope_targets(&state, &scope);
    let skills = store.list()?;

    let mut cells = Vec::new();
    for t in &targets {
        for s in &skills {
            let p = t.path.join(&s.name);
            if std::fs::symlink_metadata(&p).is_err() {
                continue; // 未安装的格子不占用传输体积，前端默认为 none
            }
            let (kind, note) = match scan::classify(&p, &store, &manifest)? {
                EntryKind::Managed => ("symlink", None),
                EntryKind::Copied => ("copy", None),
                EntryKind::Diverged => ("diverged", None),
                EntryKind::Unmanaged => {
                    ("conflict", Some("该目录下已存在同名真实目录，需要先迁移".into()))
                }
                EntryKind::ForeignLink => {
                    let tgt = std::fs::read_link(&p).unwrap_or_default();
                    ("foreign", Some(format!("现指向库外 {}", tgt.display())))
                }
                EntryKind::Dangling => ("foreign", Some("软链接已失效，指向的目标不存在".into())),
            };
            cells.push(CellView { skill: s.name.clone(), dir: t.label.clone(), kind, note });
        }
    }

    Ok(MatrixState {
        targets: targets
            .iter()
            .map(|t| TargetView {
                dir: t.label.clone(),
                agents: t.agents.clone(),
                exists: t.exists,
                full: t.path.to_string_lossy().into_owned(),
            })
            .collect(),
        cells,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixChange {
    pub skill: String,
    pub dir: String,
    /// install | remove | switch | overwrite
    pub op: String,
    pub mode: Option<InstallMode>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpResult {
    pub skill: String,
    pub dir: String,
    pub op: String,
    pub mode: Option<InstallMode>,
    pub ok: bool,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn apply_matrix(
    state: State<'_, AppState>,
    scope: String,
    changes: Vec<MatrixChange>,
) -> Result<Vec<OpResult>> {
    let store = state.require_store()?;
    let mut manifest = store.load_manifest();
    let project = (scope != "global").then_some(scope.as_str());
    let mut out = Vec::new();

    for c in changes {
        let dir = state.resolve_dir(&c.dir, project);
        let mode = c.mode.unwrap_or(InstallMode::Symlink);
        // 单条失败不能中断整批——用户勾了十几格，不该因为一格权限问题全军覆没
        let r = match c.op.as_str() {
            "install" => link::install(&store, &c.skill, &dir, mode, &mut manifest),
            "remove" => link::uninstall(&store, &c.skill, &dir, &mut manifest),
            "switch" => link::switch_mode(&store, &c.skill, &dir, mode, &mut manifest),
            "overwrite" => link::overwrite_copy(&store, &c.skill, &dir, &mut manifest),
            other => Err(Error::Other(format!("未知操作 {other}"))),
        };
        out.push(OpResult {
            skill: c.skill,
            dir: c.dir,
            op: c.op,
            mode: c.mode,
            ok: r.is_ok(),
            error: r.err().map(|e| e.to_string()),
        });
    }
    store.save_manifest(&manifest)?;
    Ok(out)
}

/* ------------------------------------------------------------------ *
 *  发现
 * ------------------------------------------------------------------ */

#[tauri::command]
pub async fn search_registry(query: String, owner: Option<String>) -> Result<Vec<RegistryHit>> {
    registry::search(&query, owner.as_deref()).await
}

#[tauri::command]
pub async fn acquire_skill(
    app: AppHandle,
    state: State<'_, AppState>,
    pkg: String,
    skill: Option<String>,
) -> Result<AcquireResult> {
    let store = state.store();
    acquire::acquire(&state.runner()?, &store, &pkg, skill.as_deref(), &logger(&app))
}

/* ------------------------------------------------------------------ *
 *  散落 skill
 * ------------------------------------------------------------------ */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScatteredItem {
    pub name: String,
    pub dir: String,
    pub path: String,
    pub agents: Vec<String>,
    pub size: String,
    /// 库里已有同名，迁移时必须改名
    pub duplicate: bool,
    pub suggested_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DanglingItem {
    pub path: String,
    pub display: String,
    pub target: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScatteredReport {
    pub items: Vec<ScatteredItem>,
    pub dangling: Vec<DanglingItem>,
}

fn human_size(n: u64) -> String {
    if n >= 1 << 20 {
        format!("{:.1} MB", n as f64 / (1u64 << 20) as f64)
    } else {
        format!("{} KB", (n as f64 / 1024.0).ceil() as u64)
    }
}

#[tauri::command]
pub async fn list_scattered(state: State<'_, AppState>) -> Result<ScatteredReport> {
    let store = state.store();
    let manifest = store.load_manifest();
    let mut items = Vec::new();
    let mut dangling = Vec::new();

    let cfg = state.cfg();
    let mut all: Vec<crate::core::agents::TargetDir> =
        enabled_global_targets(&state.registry, &state.env, &cfg.managed_agents);
    for p in cfg.projects {
        all.extend(enabled_project_targets(&state.registry, &p, &cfg.managed_agents));
    }

    for t in all {
        for e in scan::scan_target(&t.path, &store, &manifest)? {
            match e.kind {
                EntryKind::Unmanaged => items.push(ScatteredItem {
                    duplicate: store.has(&e.name),
                    suggested_name: migrate::suggest_name(&store, &e.name),
                    dir: state.env.display(&t.path),
                    agents: t.agents.clone(),
                    size: human_size(e.size.unwrap_or(0)),
                    name: e.name,
                    path: e.path,
                }),
                EntryKind::Dangling => dangling.push(DanglingItem {
                    display: state.env.display(std::path::Path::new(&e.path)),
                    target: e.target.unwrap_or_default(),
                    path: e.path,
                }),
                _ => {}
            }
        }
    }
    Ok(ScatteredReport { items, dangling })
}

#[tauri::command]
pub async fn migrate_scattered(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
    backfill: bool,
    keep_backup: bool,
) -> Result<migrate::MigrateResult> {
    let store = state.store();
    let mut manifest = store.load_manifest();
    let backups = migrate::backup_root(&state.app_data);
    migrate::migrate(
        &store,
        std::path::Path::new(&path),
        new_name.trim(),
        backfill,
        keep_backup.then_some(backups.as_path()),
        &mut manifest,
    )
}

#[tauri::command]
pub async fn clean_dangling(state: State<'_, AppState>) -> Result<u32> {
    let store = state.store();
    let manifest = store.load_manifest();
    let mut n = 0;
    for dir in state.all_target_dirs() {
        n += link::clean_dangling(&dir, &store, &manifest)?;
    }
    Ok(n)
}
