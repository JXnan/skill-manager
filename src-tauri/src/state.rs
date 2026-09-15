use crate::core::agents::Registry;
use crate::core::config::{AppConfig, ConfigFile};
use crate::core::error::{Error, Result};
use crate::core::paths::EnvDirs;
use crate::core::store::Store;
use std::path::PathBuf;
use std::sync::Mutex;

/// 应用级共享状态。命令层通过它拿到配置、仓库与 agent 注册表。
pub struct AppState {
    pub env: EnvDirs,
    pub registry: Registry,
    pub config_file: ConfigFile,
    pub config: Mutex<AppConfig>,
    /// 备份根目录（迁移散落实体时用）
    pub app_data: PathBuf,
}

impl AppState {
    pub fn new(agents_json: &str, config_dir: PathBuf, app_data: PathBuf) -> Result<Self> {
        let env = EnvDirs::from_env();
        let registry = Registry::load(agents_json, &env)?;
        let config_file = ConfigFile::new(config_dir);
        let config = config_file.load(&env);
        Ok(Self { env, registry, config_file, config: Mutex::new(config), app_data })
    }

    pub fn cfg(&self) -> AppConfig {
        self.config.lock().expect("config mutex").clone()
    }

    pub fn store(&self) -> Store {
        Store::new(self.cfg().store_path)
    }

    pub fn save_cfg(&self, next: AppConfig) -> Result<()> {
        self.config_file.save(&next)?;
        *self.config.lock().expect("config mutex") = next;
        Ok(())
    }

    /// 所有已知的目标目录：全局 + 已登记项目。反查引用、扫描散落时都要用到。
    pub fn all_target_dirs(&self) -> Vec<PathBuf> {
        let cfg = self.cfg();
        let mut dirs: Vec<PathBuf> =
            crate::core::agents::enabled_global_targets(&self.registry, &self.env, &cfg.managed_agents)
                .into_iter()
                .map(|t| t.path)
                .collect();
        for p in cfg.projects {
            for t in crate::core::agents::enabled_project_targets(&self.registry, &p, &cfg.managed_agents) {
                dirs.push(t.path);
            }
        }
        dirs.sort();
        dirs.dedup();
        dirs
    }

    pub fn runner(&self) -> Result<crate::core::acquire::Runner> {
        crate::core::acquire::Runner::new(self.cfg().node_path.as_deref(), &self.env)
    }

    /// 前端传来的目录一律是展示形态（`~/...` 或项目相对路径），
    /// 这里统一还原成绝对路径——命令层绝不直接拿字符串当路径用。
    pub fn resolve_dir(&self, dir: &str, project: Option<&str>) -> PathBuf {
        if dir.starts_with('~') || dir.starts_with('/') {
            self.env.resolve(dir)
        } else if let Some(p) = project {
            self.env.resolve(p).join(dir)
        } else {
            self.env.resolve(dir)
        }
    }

    pub fn require_store(&self) -> Result<Store> {
        let s = self.store();
        if !s.exists() {
            return Err(Error::Other(format!(
                "仓库目录 {} 不存在，请先在设置里创建或改用其他路径",
                s.root.display()
            )));
        }
        Ok(s)
    }
}
