//! 全仓库唯一知道「当前跑在什么系统上」的地方。
//!
//! 其余代码一律调这里的函数，不自己写 `#[cfg]` 分支。理由是 `#[cfg]` 属于条件编译：
//! 在 macOS 上构建时，另一个平台的分支根本不参与检查，漏掉一处编译器不会提醒你，
//! 要等推到目标平台才炸。把差异收敛到一个文件，加平台时只改这里。

use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    MacOs,
    Linux,
}

impl Os {
    /// 当前构建目标。整个仓库只在调用点用它一次，其余地方把 os 当参数传，
    /// 这样另一个平台的逻辑也能在本机被测到。
    pub const CURRENT: Os = if cfg!(target_os = "macos") { Os::MacOs } else { Os::Linux };
}

/// node 的常见安装位置，顺序即优先级（越靠前越优先）。
///
/// `os` 与 `home` 都是参数而非直接读环境，是为了能在 macOS 上真实单测 Linux 的推导——
/// 否则这段逻辑要等真跑在 Linux 上才知道对不对，而那正是我们验证不了的地方。
///
/// 返回的是候选路径，不保证存在；调用方自己 `.find(|p| p.is_file())`。
pub fn node_candidates(os: Os, home: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();

    // 版本管理器排在系统包之前：装了 nvm/volta 的人通常就是想用它管版本，
    // 而不是用发行版仓库里那个可能很旧的 node。
    out.extend(nvm_versions(home));
    out.push(home.join(".volta/bin/node"));

    match os {
        Os::MacOs => {
            out.push(PathBuf::from("/opt/homebrew/bin/node")); // Apple Silicon 的 Homebrew
            out.push(PathBuf::from("/usr/local/bin/node")); // Intel 的 Homebrew，或手工安装
        }
        Os::Linux => {
            out.push(PathBuf::from("/usr/bin/node")); // 发行版包管理器
            out.push(PathBuf::from("/usr/local/bin/node")); // 手工安装
            out.push(PathBuf::from("/snap/bin/node"));
            out.push(PathBuf::from("/home/linuxbrew/.linuxbrew/bin/node"));
        }
    }
    out
}

/// 展开 `~/.nvm/versions/node/*/bin/node`，版本号大的排前面。
///
/// 目录名形如 `v22.1.0`，直接按字符串倒序对同位数版本是对的；
/// 跨位数（v9 vs v10）会排错，但 nvm 早已不再产出个位数主版本，不值得为此引入语义化版本解析。
fn nvm_versions(home: &Path) -> Vec<PathBuf> {
    let root = home.join(".nvm/versions/node");
    let Ok(rd) = std::fs::read_dir(&root) else { return vec![] };
    let mut versions: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    versions.sort();
    versions.into_iter().rev().map(|v| v.join("bin/node")).collect()
}

/// 兜底询问 node 位置时用哪个 shell。
///
/// 之前写死 `/bin/zsh`——那是 macOS 的默认 shell，但很多 Linux 发行版压根没装 zsh，
/// 这一步会静默失败。优先用用户自己的 `$SHELL`，取不到才按平台回落。
pub fn login_shell(os: Os, shell_env: Option<&str>) -> PathBuf {
    if let Some(s) = shell_env.map(str::trim).filter(|s| !s.is_empty()) {
        return PathBuf::from(s);
    }
    match os {
        Os::MacOs => PathBuf::from("/bin/zsh"),
        Os::Linux => PathBuf::from("/bin/bash"),
    }
}

/// 建立指向 `target` 的链接。
///
/// Linux 与 macOS 同为 Unix，实现相同。留出这一层是为了将来支持 Windows——
/// 那边要改用目录 junction（Windows 建符号链接需要管理员权限或开发者模式，
/// junction 不需要），届时只改这个函数。
pub fn make_link(target: &Path, link: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

/// 删除一条链接（不是删目标）。
///
/// Unix 上链接就是个文件，`remove_file` 即可。Windows 上目录 reparse point
/// 要用 `remove_dir`，这也是这层封装存在的理由之一。
pub fn remove_link(path: &Path) -> io::Result<()> {
    std::fs::remove_file(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contains(v: &[PathBuf], s: &str) -> bool {
        v.iter().any(|p| p == Path::new(s))
    }

    #[test]
    fn linux_looks_in_distro_paths_and_not_homebrew() {
        let c = node_candidates(Os::Linux, Path::new("/home/u"));
        assert!(contains(&c, "/usr/bin/node"));
        assert!(contains(&c, "/snap/bin/node"));
        assert!(contains(&c, "/home/linuxbrew/.linuxbrew/bin/node"));
        assert!(
            !contains(&c, "/opt/homebrew/bin/node"),
            "/opt/homebrew 是 macOS 专有，不该出现在 Linux 的候选里"
        );
    }

    #[test]
    fn macos_looks_in_homebrew_and_not_distro_paths() {
        let c = node_candidates(Os::MacOs, Path::new("/Users/u"));
        assert!(contains(&c, "/opt/homebrew/bin/node"));
        assert!(contains(&c, "/usr/local/bin/node"));
        assert!(!contains(&c, "/snap/bin/node"), "snap 是 Linux 的东西");
        assert!(!contains(&c, "/usr/bin/node"), "macOS 系统自带目录里没有 node");
    }

    #[test]
    fn volta_is_checked_on_both_platforms() {
        for os in [Os::MacOs, Os::Linux] {
            let c = node_candidates(os, Path::new("/h"));
            assert!(contains(&c, "/h/.volta/bin/node"), "{os:?} 漏了 volta");
        }
    }

    #[test]
    fn nvm_versions_come_newest_first() {
        let t = tempfile::tempdir().unwrap();
        for v in ["v18.20.0", "v20.11.0", "v22.8.0"] {
            std::fs::create_dir_all(t.path().join(".nvm/versions/node").join(v).join("bin")).unwrap();
        }
        let c = node_candidates(Os::Linux, t.path());
        let nvm: Vec<String> = c
            .iter()
            .filter(|p| p.to_string_lossy().contains(".nvm"))
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        assert_eq!(nvm.len(), 3);
        assert!(nvm[0].contains("v22.8.0"), "最新版本要排最前：{nvm:?}");
        assert!(nvm[2].contains("v18.20.0"), "最旧版本要排最后：{nvm:?}");
    }

    #[test]
    fn version_managers_outrank_system_packages() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join(".nvm/versions/node/v22.0.0/bin")).unwrap();
        let c = node_candidates(Os::Linux, t.path());
        let nvm_at = c.iter().position(|p| p.to_string_lossy().contains(".nvm")).unwrap();
        let sys_at = c.iter().position(|p| p == Path::new("/usr/bin/node")).unwrap();
        assert!(nvm_at < sys_at, "装了 nvm 就该优先用 nvm 的版本");
    }

    #[test]
    fn missing_nvm_dir_is_not_an_error() {
        let c = node_candidates(Os::Linux, Path::new("/nonexistent-home"));
        assert!(!c.is_empty(), "没装 nvm 也要能回落到系统路径");
        assert!(contains(&c, "/usr/bin/node"));
    }

    #[test]
    fn login_shell_prefers_user_shell() {
        assert_eq!(login_shell(Os::Linux, Some("/usr/bin/fish")), Path::new("/usr/bin/fish"));
        assert_eq!(login_shell(Os::MacOs, Some("/bin/bash")), Path::new("/bin/bash"));
    }

    #[test]
    fn login_shell_falls_back_per_platform() {
        // Linux 上很多发行版没装 zsh，回落到 zsh 会静默失败
        assert_eq!(login_shell(Os::Linux, None), Path::new("/bin/bash"));
        assert_eq!(login_shell(Os::MacOs, None), Path::new("/bin/zsh"));
        // 空字符串等同于没设
        assert_eq!(login_shell(Os::Linux, Some("  ")), Path::new("/bin/bash"));
    }

    #[test]
    fn link_roundtrip() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("real");
        std::fs::create_dir_all(&target).unwrap();
        let link = t.path().join("link");

        make_link(&target, &link).unwrap();
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_link(&link).unwrap(), target);

        remove_link(&link).unwrap();
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert!(target.is_dir(), "删链接不能碰到目标");
    }
}
