use crate::core::error::{Error, IoContext, Result};
use crate::core::hash;
use crate::core::paths::is_ignored;
use crate::core::skillmd;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const MANIFEST: &str = "manifest.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallMode {
    /// 目标目录下放一个指向仓库实体的软链接：仓库一更新，所有目标立刻生效
    Symlink,
    /// 目标目录下放一份独立副本：可随项目提交 git，但不会跟随仓库更新
    Copy,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkillMeta {
    pub source: Option<String>,
    pub source_type: Option<String>,
    pub skill_path: Option<String>,
    pub computed_hash: Option<String>,
    pub installed_at: Option<String>,
    pub updated_at: Option<String>,
}

/// 一条「复制安装」的记录。
///
/// 为什么非记不可：软链接靠 `readlink` 就能反查出是谁、指向哪，
/// 但复制出去的副本在文件系统里和用户自己放的目录长得一模一样，
/// 没有这个账本就无法区分「本工具装的副本」和「散落的未纳管实体」。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRecord {
    pub dir: String,
    pub mode: InstallMode,
    /// 复制那一刻的内容哈希，用作「这份副本出自本工具」的凭据
    pub copied_hash: Option<String>,
    pub copied_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    #[serde(default)]
    pub skills: BTreeMap<String, SkillMeta>,
    /// skill 名 → 复制安装点列表（软链接不记在这里，扫盘即可反查）
    #[serde(default)]
    pub installs: BTreeMap<String, Vec<InstallRecord>>,
}

impl Default for Manifest {
    fn default() -> Self {
        Self { version: 1, skills: BTreeMap::new(), installs: BTreeMap::new() }
    }
}

impl Manifest {
    pub fn copy_record(&self, name: &str, dir: &Path) -> Option<&InstallRecord> {
        self.installs
            .get(name)?
            .iter()
            .find(|r| Path::new(&r.dir) == dir && r.mode == InstallMode::Copy)
    }

    pub fn put_copy(&mut self, name: &str, dir: &Path, hash: String) {
        let rec = InstallRecord {
            dir: dir.to_string_lossy().into_owned(),
            mode: InstallMode::Copy,
            copied_hash: Some(hash),
            copied_at: Some(now()),
        };
        let list = self.installs.entry(name.to_string()).or_default();
        match list.iter_mut().find(|r| Path::new(&r.dir) == dir) {
            Some(existing) => *existing = rec,
            None => list.push(rec),
        }
    }

    pub fn drop_install(&mut self, name: &str, dir: &Path) {
        if let Some(list) = self.installs.get_mut(name) {
            list.retain(|r| Path::new(&r.dir) != dir);
            if list.is_empty() {
                self.installs.remove(name);
            }
        }
    }
}

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// 仓库视图里的一行
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillItem {
    pub name: String,
    pub path: String,
    pub description: Option<String>,
    pub source: Option<String>,
    pub hash: Option<String>,
    pub updated_at: Option<String>,
}

pub struct Store {
    pub root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn exists(&self) -> bool {
        self.root.is_dir()
    }

    pub fn init(&self) -> Result<()> {
        std::fs::create_dir_all(&self.root).ctx(&format!("创建仓库目录 {}", self.root.display()))?;
        if !self.manifest_path().exists() {
            self.save_manifest(&Manifest::default())?;
        }
        Ok(())
    }

    pub fn manifest_path(&self) -> PathBuf {
        self.root.join(MANIFEST)
    }

    pub fn entity(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    /// manifest 读坏了不该让整个应用打不开——退化为空账本，
    /// 后续写回时会重建。真正致命的只有仓库目录读不了。
    pub fn load_manifest(&self) -> Manifest {
        std::fs::read_to_string(self.manifest_path())
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn save_manifest(&self, m: &Manifest) -> Result<()> {
        std::fs::create_dir_all(&self.root).ctx("创建仓库目录")?;
        let tmp = self.root.join(".manifest.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(m)?).ctx("写 manifest")?;
        std::fs::rename(&tmp, self.manifest_path()).ctx("提交 manifest")?;
        Ok(())
    }

    /// 枚举仓库里的实体。以文件系统为准、manifest 为辅：
    /// 用户手工塞进仓库的目录也应该被看见，只是没有来源信息。
    pub fn list(&self) -> Result<Vec<SkillItem>> {
        if !self.exists() {
            return Ok(vec![]);
        }
        let m = self.load_manifest();
        let mut out = Vec::new();
        for e in std::fs::read_dir(&self.root).ctx(&format!("读取仓库 {}", self.root.display()))? {
            let e = e?;
            let name = e.file_name().to_string_lossy().into_owned();
            if is_ignored(&name) || !e.path().is_dir() {
                continue;
            }
            let meta = m.skills.get(&name);
            out.push(SkillItem {
                description: skillmd::read(&e.path()).description,
                path: e.path().to_string_lossy().into_owned(),
                source: meta.and_then(|x| x.source.clone()),
                hash: meta.and_then(|x| x.computed_hash.clone()).map(|h| hash::short(&h)),
                updated_at: meta.and_then(|x| x.updated_at.clone()),
                name,
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    pub fn has(&self, name: &str) -> bool {
        self.entity(name).is_dir()
    }

    /// 原地原子替换实体：`.new` 落好 → 旧的挪成 `.old` → 新的改名就位 → 删 `.old`。
    ///
    /// 软链接指向的是 `<store>/<name>` 这个**路径**，只要路径不变，
    /// 所有已建立的软链接自动指到新内容，无需重建。中途任一步失败都能回滚。
    pub fn atomic_replace(&self, name: &str, fresh: &Path) -> Result<()> {
        let dst = self.entity(name);
        let staged = self.root.join(format!(".{name}.new"));
        let backup = self.root.join(format!(".{name}.old"));
        let _ = std::fs::remove_dir_all(&staged);
        let _ = std::fs::remove_dir_all(&backup);

        copy_dir(fresh, &staged).ctx("暂存新实体")?;

        if dst.exists() {
            if let Err(e) = std::fs::rename(&dst, &backup) {
                let _ = std::fs::remove_dir_all(&staged);
                return Err(Error::Io(format!("挪开旧实体失败：{e}")));
            }
        }
        if let Err(e) = std::fs::rename(&staged, &dst) {
            // 换上新的失败了，把旧的放回去，不能留下空缺
            let _ = std::fs::rename(&backup, &dst);
            let _ = std::fs::remove_dir_all(&staged);
            return Err(Error::Io(format!("换上新实体失败，已回滚：{e}")));
        }
        let _ = std::fs::remove_dir_all(&backup);
        Ok(())
    }
}

/// 递归复制目录。遇到软链接按「复制链接本身」处理，避免把仓库外的内容拉进来。
pub fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let name = e.file_name();
        if name == ".DS_Store" {
            continue;
        }
        let src = e.path();
        let dst = to.join(&name);
        let ft = std::fs::symlink_metadata(&src)?.file_type();
        if ft.is_symlink() {
            let target = std::fs::read_link(&src)?;
            crate::core::platform::make_link(&target, &dst)?;
        } else if ft.is_dir() {
            copy_dir(&src, &dst)?;
        } else {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store_with(name: &str, body: &str) -> (tempfile::TempDir, Store) {
        let t = tempfile::tempdir().unwrap();
        let s = Store::new(t.path().join("store"));
        s.init().unwrap();
        let d = s.entity(name);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), body).unwrap();
        (t, s)
    }

    #[test]
    fn manifest_roundtrips() {
        let (_t, s) = store_with("a", "---\nname: a\n---\n");
        let mut m = s.load_manifest();
        m.skills.insert(
            "a".into(),
            SkillMeta { source: Some("o/r".into()), computed_hash: Some("abc".into()), ..Default::default() },
        );
        m.put_copy("a", Path::new("/x/y"), "h1".into());
        s.save_manifest(&m).unwrap();

        let back = s.load_manifest();
        assert_eq!(back.skills["a"].source.as_deref(), Some("o/r"));
        assert_eq!(back.copy_record("a", Path::new("/x/y")).unwrap().copied_hash.as_deref(), Some("h1"));
        assert!(back.copy_record("a", Path::new("/nope")).is_none());
    }

    #[test]
    fn list_reads_description_from_skill_md() {
        let (_t, s) = store_with("a", "---\nname: a\ndescription: 描述文本\n---\n");
        let items = s.list().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].description.as_deref(), Some("描述文本"));
    }

    #[test]
    fn list_skips_manifest_and_hidden_entries() {
        let (_t, s) = store_with("a", "x");
        std::fs::create_dir_all(s.root.join(".trash")).unwrap();
        std::fs::write(s.root.join(".DS_Store"), "junk").unwrap();
        assert_eq!(s.list().unwrap().len(), 1);
    }

    #[test]
    fn atomic_replace_swaps_content_in_place() {
        let (t, s) = store_with("a", "old");
        let fresh = t.path().join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        std::fs::write(fresh.join("SKILL.md"), "new").unwrap();

        s.atomic_replace("a", &fresh).unwrap();
        assert_eq!(std::fs::read_to_string(s.entity("a").join("SKILL.md")).unwrap(), "new");
        // 中间态目录不能留下
        assert!(!s.root.join(".a.new").exists());
        assert!(!s.root.join(".a.old").exists());
    }

    #[test]
    fn atomic_replace_keeps_old_entity_when_source_is_missing() {
        let (t, s) = store_with("a", "old");
        let err = s.atomic_replace("a", &t.path().join("does-not-exist"));
        assert!(err.is_err());
        // 失败后旧实体必须原封不动，不能出现「删了旧的又没换上新的」
        assert_eq!(std::fs::read_to_string(s.entity("a").join("SKILL.md")).unwrap(), "old");
    }

    /// 库内实体是软链接时，仓库列表要照常显示它（当成一个普通 skill）。
    #[test]
    fn list_includes_entities_that_are_symlinks() {
        let (t, s) = store_with("a", "x");
        let outside = t.path().join("outside/b");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("SKILL.md"), "---\nname: b\ndescription: 引用进来的\n---\n").unwrap();
        std::os::unix::fs::symlink(&outside, s.entity("b")).unwrap();

        let items = s.list().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[1].name, "b");
        assert_eq!(items[1].description.as_deref(), Some("引用进来的"));
        assert!(s.has("b"));
    }

    /// 复制安装的源头若是这样一条引用，要复制它指向的内容，而不是复制出一条链接。
    #[test]
    fn copying_from_a_symlinked_source_dir_copies_the_contents() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("SKILL.md"), "v1").unwrap();
        let link = t.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();

        let to = t.path().join("to");
        copy_dir(&link, &to).unwrap();
        assert!(!std::fs::symlink_metadata(&to).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(to.join("SKILL.md")).unwrap(), "v1");
    }

    #[test]
    fn symlinks_are_copied_as_links_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "s").unwrap();

        let from = t.path().join("from");
        std::fs::create_dir_all(&from).unwrap();
        std::os::unix::fs::symlink(&outside, from.join("ln")).unwrap();

        let to = t.path().join("to");
        copy_dir(&from, &to).unwrap();
        assert!(std::fs::symlink_metadata(to.join("ln")).unwrap().file_type().is_symlink());
    }
}
