use crate::core::error::{IoContext, Result};
use crate::core::paths::EnvDirs;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

fn default_store(env: &EnvDirs) -> PathBuf {
    env.home.join(".skills-store")
}

/// 返回首次使用时默认纳入管理范围的 Agent ID。
///
/// 参数说明：
/// 无参数。
///
/// 返回值说明：
/// @returns 通用目录、Codex、Cursor 和 Claude Code 的稳定 ID 列表。
fn default_managed_agents() -> Vec<String> {
    ["universal", "codex", "cursor", "claude-code"]
        .into_iter()
        .map(str::to_owned)
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    /// 中立仓库目录。刻意不用 `~/.agents/skills`——那是 cline/zed/warp 等
    /// 6 个 agent 的**全局** skill 目录，库设在那里等于入库即对它们生效且无法单独关闭。
    pub store_path: PathBuf,
    /// 用户手填的 node 路径；留空则按 which → nvm → homebrew → 登录 shell 顺序探测
    pub node_path: Option<PathBuf>,
    pub projects: Vec<PathBuf>,
    /// 用户选择纳入矩阵与散落扫描的 Agent；缺少该字段的旧配置使用默认四项。
    #[serde(default = "default_managed_agents")]
    pub managed_agents: Vec<String>,
}

impl AppConfig {
    pub fn defaults(env: &EnvDirs) -> Self {
        Self {
            store_path: default_store(env),
            node_path: None,
            projects: vec![],
            managed_agents: default_managed_agents(),
        }
    }
}

pub struct ConfigFile {
    path: PathBuf,
}

impl ConfigFile {
    pub fn new(dir: PathBuf) -> Self {
        Self { path: dir.join("config.json") }
    }

    /// 配置读不出来就用默认值继续跑。配置损坏不该让应用打不开，
    /// 用户在设置页改一次就恢复了。
    pub fn load(&self, env: &EnvDirs) -> AppConfig {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_else(|| AppConfig::defaults(env))
    }

    pub fn save(&self, c: &AppConfig) -> Result<()> {
        if let Some(p) = self.path.parent() {
            std::fs::create_dir_all(p).ctx("创建配置目录")?;
        }
        std::fs::write(&self.path, serde_json::to_vec_pretty(c)?).ctx("写配置")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_point_at_a_neutral_store_not_an_agent_dir() {
        let env = EnvDirs::with_home(PathBuf::from("/tmp/h"));
        let c = AppConfig::defaults(&env);
        assert_eq!(c.store_path, PathBuf::from("/tmp/h/.skills-store"));
        assert_ne!(c.store_path, PathBuf::from("/tmp/h/.agents/skills"));
    }

    #[test]
    fn config_roundtrips() {
        let t = tempfile::tempdir().unwrap();
        let env = EnvDirs::with_home(t.path().to_path_buf());
        let f = ConfigFile::new(t.path().join("cfg"));
        let mut c = AppConfig::defaults(&env);
        c.projects.push(PathBuf::from("/proj/a"));
        c.node_path = Some(PathBuf::from("/usr/local/bin/node"));
        f.save(&c).unwrap();

        let back = f.load(&env);
        assert_eq!(back.projects, vec![PathBuf::from("/proj/a")]);
        assert_eq!(back.node_path, Some(PathBuf::from("/usr/local/bin/node")));
        assert_eq!(back.managed_agents, vec!["universal", "codex", "cursor", "claude-code"]);
    }

    #[test]
    fn old_config_gets_default_managed_agents() {
        let t = tempfile::tempdir().unwrap();
        let env = EnvDirs::with_home(t.path().to_path_buf());
        std::fs::create_dir_all(t.path().join("cfg")).unwrap();
        std::fs::write(
            t.path().join("cfg/config.json"),
            r#"{"storePath":"/tmp/store","nodePath":null,"projects":[]}"#,
        )
        .unwrap();

        let c = ConfigFile::new(t.path().join("cfg")).load(&env);
        assert_eq!(c.managed_agents, vec!["universal", "codex", "cursor", "claude-code"]);
    }

    #[test]
    fn corrupt_config_falls_back_to_defaults() {
        let t = tempfile::tempdir().unwrap();
        let env = EnvDirs::with_home(t.path().to_path_buf());
        std::fs::create_dir_all(t.path().join("cfg")).unwrap();
        std::fs::write(t.path().join("cfg/config.json"), "{ 这不是 json").unwrap();
        let c = ConfigFile::new(t.path().join("cfg")).load(&env);
        assert_eq!(c.store_path, t.path().join(".skills-store"));
    }
}
