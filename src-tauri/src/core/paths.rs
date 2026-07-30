use std::path::{Path, PathBuf};

/// agents.json 里的路径写成 `{HOME}/.cursor/skills` 这样的模版，
/// 由这里按运行时环境展开——生成 JSON 的机器和运行的机器不一定是同一台。
#[derive(Debug, Clone)]
pub struct EnvDirs {
    pub home: PathBuf,
    pub config_home: PathBuf,
    pub codex_home: PathBuf,
    pub claude_home: PathBuf,
    pub vibe_home: PathBuf,
    pub hermes_home: PathBuf,
    pub autohand_home: PathBuf,
    pub grok_home: PathBuf,
    pub cwd: PathBuf,
}

fn env_or(key: &str, fallback: PathBuf) -> PathBuf {
    match std::env::var(key) {
        Ok(v) if !v.trim().is_empty() => PathBuf::from(v.trim()),
        _ => fallback,
    }
}

impl EnvDirs {
    pub fn from_env() -> Self {
        let home = std::env::var("HOME").map(PathBuf::from).unwrap_or_default();
        Self::with_home(home)
    }

    /// 测试与端到端验证用：把整套目录锚定到一个隔离的 HOME 上。
    pub fn with_home(home: PathBuf) -> Self {
        Self {
            config_home: env_or("XDG_CONFIG_HOME", home.join(".config")),
            codex_home: env_or("CODEX_HOME", home.join(".codex")),
            claude_home: env_or("CLAUDE_CONFIG_DIR", home.join(".claude")),
            vibe_home: env_or("VIBE_HOME", home.join(".vibe")),
            hermes_home: env_or("HERMES_HOME", home.join(".hermes")),
            autohand_home: env_or("AUTOHAND_HOME", home.join(".autohand")),
            grok_home: env_or("GROK_HOME", home.join(".grok")),
            cwd: std::env::current_dir().unwrap_or_else(|_| home.clone()),
            home,
        }
    }

    pub fn expand(&self, template: &str) -> PathBuf {
        let s = template
            .replace("{CONFIG_HOME}", &self.config_home.to_string_lossy())
            .replace("{CODEX_HOME}", &self.codex_home.to_string_lossy())
            .replace("{CLAUDE_HOME}", &self.claude_home.to_string_lossy())
            .replace("{VIBE_HOME}", &self.vibe_home.to_string_lossy())
            .replace("{HERMES_HOME}", &self.hermes_home.to_string_lossy())
            .replace("{AUTOHAND_HOME}", &self.autohand_home.to_string_lossy())
            .replace("{GROK_HOME}", &self.grok_home.to_string_lossy())
            .replace("{CWD}", &self.cwd.to_string_lossy())
            .replace("{HOME}", &self.home.to_string_lossy());
        PathBuf::from(s)
    }

    /// 界面上一律显示 `~/.claude/skills` 而不是展开后的长路径。
    pub fn display(&self, p: &Path) -> String {
        match p.strip_prefix(&self.home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
            Ok(rest) => format!("~/{}", rest.to_string_lossy()),
            Err(_) => p.to_string_lossy().into_owned(),
        }
    }

    /// 反向：把用户/配置里写的 `~/...` 还原成绝对路径。
    pub fn resolve(&self, s: &str) -> PathBuf {
        if s == "~" {
            self.home.clone()
        } else if let Some(rest) = s.strip_prefix("~/") {
            self.home.join(rest)
        } else {
            PathBuf::from(s)
        }
    }
}

/// macOS 文件系统大小写不敏感，skill 名比较统一转小写。
pub fn norm_name(s: &str) -> String {
    s.trim().to_lowercase()
}

/// 扫描时要跳过的条目：`.DS_Store`、其他点开头的隐藏项。
pub fn is_ignored(name: &str) -> bool {
    name.starts_with('.')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expand_and_display_roundtrip() {
        let env = EnvDirs::with_home(PathBuf::from("/tmp/h"));
        assert_eq!(env.expand("{HOME}/.cursor/skills"), PathBuf::from("/tmp/h/.cursor/skills"));
        assert_eq!(env.display(&PathBuf::from("/tmp/h/.cursor/skills")), "~/.cursor/skills");
        assert_eq!(env.resolve("~/.cursor/skills"), PathBuf::from("/tmp/h/.cursor/skills"));
        // 不在 HOME 下的路径原样显示
        assert_eq!(env.display(&PathBuf::from("/opt/x")), "/opt/x");
    }

    #[test]
    fn hidden_entries_are_ignored() {
        assert!(is_ignored(".DS_Store"));
        assert!(is_ignored(".git"));
        assert!(!is_ignored("android-adb"));
    }
}
