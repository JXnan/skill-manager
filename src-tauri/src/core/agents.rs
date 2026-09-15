use crate::core::error::Result;
use crate::core::paths::EnvDirs;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// resources/agents.json 的原始条目（由 scripts/gen-agents.mjs 从 skills CLI 提取）
#[derive(Debug, Deserialize)]
struct RawAgent {
    id: String,
    display_name: String,
    project_dir: Option<String>,
    global_dir: Option<String>,
    /// detectInstalled 探测过的路径；任一存在即认为该 agent 已安装
    detect_paths: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct RawFile {
    generated_from: String,
    agents: Vec<RawAgent>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentDef {
    pub id: String,
    pub display_name: String,
    /// 项目级相对目录，如 `.claude/skills`
    pub project_dir: Option<String>,
    /// 展开后的全局绝对目录；eve / promptscript 只有项目级，这里为 None
    pub global_dir: Option<PathBuf>,
    pub installed: bool,
}

pub struct Registry {
    pub agents: Vec<AgentDef>,
    pub generated_from: String,
}

/// `isUniversalAgent` 的判据：项目级目录恰好是 `.agents/skills`。
///
/// 这条规则决定了 `npx skills add` 把实体放到哪儿——选中的 agent 里只要有一个
/// universal，实体就落在 `~/.agents/skills`，其余 agent 建软链指过去。
/// acquire.rs 正是靠它挑暂存用的 agent（见那边的注释）。
pub fn is_universal(project_dir: Option<&str>) -> bool {
    project_dir == Some(".agents/skills")
}

impl Registry {
    pub fn load(json: &str, env: &EnvDirs) -> Result<Self> {
        let raw: RawFile = serde_json::from_str(json)?;
        let agents = raw
            .agents
            .into_iter()
            .map(|a| {
                // 没有探测判据的 agent（kimchi / zcode / universal）退化为看全局目录是否存在
                let installed = if a.detect_paths.is_empty() {
                    a.global_dir
                        .as_deref()
                        .map(|d| env.expand(d).exists())
                        .unwrap_or(false)
                } else {
                    a.detect_paths.iter().any(|p| env.expand(p).exists())
                };
                AgentDef {
                    id: a.id,
                    display_name: a.display_name,
                    global_dir: a.global_dir.as_deref().map(|d| env.expand(d)),
                    project_dir: a.project_dir,
                    installed,
                }
            })
            .collect();
        Ok(Self { agents, generated_from: raw.generated_from })
    }

    pub fn installed(&self) -> impl Iterator<Item = &AgentDef> {
        self.agents.iter().filter(|a| a.installed)
    }
}

/// 一个可安装到的目标目录。多个 agent 可能共用同一个目录
/// （项目级尤其明显：19 个 universal agent 全都读 `.agents/skills`），
/// 所以矩阵的列必须按解析后的绝对路径去重，否则会对同一个目录重复建链。
#[derive(Debug, Clone, Serialize)]
pub struct TargetDir {
    /// 绝对路径
    pub path: PathBuf,
    /// 界面展示用：全局是 `~/.claude/skills`，项目是相对项目根的 `.claude/skills`
    pub label: String,
    pub agents: Vec<String>,
    pub exists: bool,
}

pub fn global_targets(reg: &Registry, env: &EnvDirs) -> Vec<TargetDir> {
    target_dirs(reg, env, None, None)
}

/// 返回用户在设置中选择的全局 Agent 目标目录。
///
/// 参数说明：
/// @param reg 已加载的 Agent 注册表。
/// @param env 当前用户目录与环境变量展开器。
/// @param enabled_ids 用户选择纳入管理的 Agent ID。
///
/// 返回值说明：
/// @returns 按实际目录去重后的全局目标目录；未创建的目录也会保留，供矩阵安装时创建。
pub fn enabled_global_targets(reg: &Registry, env: &EnvDirs, enabled_ids: &[String]) -> Vec<TargetDir> {
    target_dirs(reg, env, Some(enabled_ids), None)
}

/// 返回所有已检测到 Agent 的全局目标目录；这是未启用管理筛选时的兼容入口。
///
/// 参数说明：
/// @param reg 已加载的 Agent 注册表。
/// @param env 当前用户目录与环境变量展开器。
///
/// 返回值说明：
/// @returns 按实际目录去重后的全局目标目录。
fn target_dirs(
    reg: &Registry,
    env: &EnvDirs,
    enabled_ids: Option<&[String]>,
    project: Option<&std::path::Path>,
) -> Vec<TargetDir> {
    let mut out: Vec<TargetDir> = Vec::new();
    for a in &reg.agents {
        let visible = enabled_ids
            .map(|ids| ids.iter().any(|id| id == &a.id))
            .unwrap_or(a.installed);
        if !visible {
            continue;
        }
        let dir = match project {
            Some(root) => {
                let Some(rel) = a.project_dir.clone() else { continue };
                root.join(rel)
            }
            None => {
                let Some(dir) = a.global_dir.clone() else { continue };
                dir
            }
        };
        let label = match project {
            Some(_) => a.project_dir.clone().unwrap_or_default(),
            None => env.display(&dir),
        };
        match out.iter_mut().find(|t| t.path == dir) {
            Some(t) => t.agents.push(a.display_name.clone()),
            None => out.push(TargetDir {
                exists: dir.is_dir(),
                label,
                path: dir,
                agents: vec![a.display_name.clone()],
            }),
        }
    }
    out.sort_by(|a, b| a.label.cmp(&b.label));
    out
}

pub fn project_targets(reg: &Registry, project: &std::path::Path) -> Vec<TargetDir> {
    target_dirs(reg, &EnvDirs::with_home(PathBuf::new()), None, Some(project))
}

/// 返回用户在设置中选择的项目级 Agent 目标目录。
///
/// 参数说明：
/// @param reg 已加载的 Agent 注册表。
/// @param project 项目根目录。
/// @param enabled_ids 用户选择纳入管理的 Agent ID。
///
/// 返回值说明：
/// @returns 按项目相对目录去重后的目标目录；未创建的目录也会保留。
pub fn enabled_project_targets(
    reg: &Registry,
    project: &std::path::Path,
    enabled_ids: &[String],
) -> Vec<TargetDir> {
    target_dirs(reg, &EnvDirs::with_home(PathBuf::new()), Some(enabled_ids), Some(project))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
      "generated_from": "skills@1.5.21",
      "agents": [
        {"id":"claude-code","display_name":"Claude Code","project_dir":".claude/skills",
         "global_dir":"{HOME}/.claude/skills","detect_paths":["{HOME}/.claude"]},
        {"id":"codex","display_name":"Codex","project_dir":".agents/skills",
         "global_dir":"{HOME}/.codex/skills","detect_paths":["{HOME}/.codex"]},
        {"id":"cline","display_name":"Cline","project_dir":".agents/skills",
         "global_dir":"{HOME}/.agents/skills","detect_paths":["{HOME}/.cline"]},
        {"id":"zed","display_name":"Zed","project_dir":".agents/skills",
         "global_dir":"{HOME}/.agents/skills","detect_paths":["{HOME}/.cline"]},
        {"id":"eve","display_name":"Eve","project_dir":".eve/skills",
         "global_dir":null,"detect_paths":["{HOME}/.eve"]}
      ]
    }"#;

    fn setup() -> (tempfile::TempDir, Registry, EnvDirs) {
        let t = tempfile::tempdir().unwrap();
        let home = t.path().to_path_buf();
        // 只「装」claude-code 与 cline/zed，codex 与 eve 未装
        std::fs::create_dir_all(home.join(".claude/skills")).unwrap();
        std::fs::create_dir_all(home.join(".cline")).unwrap();
        std::fs::create_dir_all(home.join(".agents/skills")).unwrap();
        let env = EnvDirs::with_home(home);
        let reg = Registry::load(SAMPLE, &env).unwrap();
        (t, reg, env)
    }

    #[test]
    fn detects_installed_agents_only() {
        let (_t, reg, _env) = setup();
        let ids: Vec<_> = reg.installed().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, vec!["claude-code", "cline", "zed"]);
    }

    #[test]
    fn agents_sharing_a_dir_collapse_into_one_column() {
        let (_t, reg, env) = setup();
        let targets = global_targets(&reg, &env);
        // cline 与 zed 的全局目录同为 ~/.agents/skills，必须合成一列
        assert_eq!(targets.len(), 2, "{:?}", targets.iter().map(|t| &t.label).collect::<Vec<_>>());
        let shared = targets.iter().find(|t| t.label == "~/.agents/skills").unwrap();
        assert_eq!(shared.agents, vec!["Cline", "Zed"]);
    }

    #[test]
    fn project_targets_dedupe_universal_agents() {
        let (_t, reg, _env) = setup();
        let targets = project_targets(&reg, std::path::Path::new("/proj"));
        let labels: Vec<_> = targets.iter().map(|t| t.label.as_str()).collect();
        assert_eq!(labels, vec![".agents/skills", ".claude/skills"]);
    }

    #[test]
    fn enabled_targets_include_selected_agents_even_when_not_detected() {
        let (_t, reg, env) = setup();
        let enabled = vec!["codex".to_owned(), "claude-code".to_owned()];
        let targets = enabled_global_targets(&reg, &env, &enabled);
        let labels: Vec<_> = targets.iter().map(|t| t.label.as_str()).collect();

        assert!(labels.contains(&"~/.codex/skills"));
        assert!(labels.contains(&"~/.claude/skills"));
    }

    #[test]
    fn universal_rule_matches_cli() {
        assert!(is_universal(Some(".agents/skills")));
        assert!(!is_universal(Some(".claude/skills")));
        assert!(!is_universal(None));
    }
}
