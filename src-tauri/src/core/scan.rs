use crate::core::error::Result;
use crate::core::hash::hash_dir;
use crate::core::paths::is_ignored;
use crate::core::store::{Manifest, Store};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    /// 软链接 → 库内实体（正常态）
    Managed,
    /// 真实目录，且 manifest 记录它是本工具复制过去的副本，内容与库一致
    Copied,
    /// 同上，但内容哈希已与库中实体不一致（本地改过，或库里更新过）
    Diverged,
    /// 软链接 → 库外（用户自建，不归本工具管）
    ForeignLink,
    /// 真实目录且无复制记录 → 迁移候选
    Unmanaged,
    /// 软链接目标不存在 → 可清理
    Dangling,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedEntry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    /// 软链接指向的目标（仅 symlink 类有值）
    pub target: Option<String>,
    pub size: Option<u64>,
}

/// 解析路径中的目录部分，**末段原样保留**。
///
/// 只解析到父目录为止，是为了容纳「库内实体本身就是一条软链接」的用法——
/// 用户把仓库外的 skill 目录软链进库，让它跟着源头走。
/// 这时对整条路径做 canonicalize 会一路穿到库外的真实位置，
/// 指向 `<store>/<name>` 的链接就会被判成 ForeignLink：界面上显示「现指向库外」，
/// 点「链接」也只是原样重建一次，状态纹丝不动，看着就像操作没生效。
///
/// 父目录仍要解析，否则 macOS 上 `/var` 与 `/private/var` 这类前缀差异会让路径怎么比都对不上。
fn canon_but_last(p: &Path) -> PathBuf {
    match (p.parent(), p.file_name()) {
        (Some(parent), Some(name)) => {
            parent.canonicalize().map(|c| c.join(name)).unwrap_or_else(|_| p.to_path_buf())
        }
        // 没有末段可留（如 `/`），退回整体解析
        _ => p.canonicalize().unwrap_or_else(|_| p.to_path_buf()),
    }
}

/// 判定单个条目的归属。这是整个工具最要害的一步：
/// 后面所有的删除动作都以它的结论为前提，误判 Unmanaged 为 Managed 就会误删用户数据。
pub fn classify(path: &Path, store: &Store, manifest: &Manifest) -> Result<EntryKind> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let meta = std::fs::symlink_metadata(path)?;

    if meta.file_type().is_symlink() {
        let raw = std::fs::read_link(path)?;
        // 相对链接要按所在目录解析后再判断归属
        let resolved = if raw.is_absolute() {
            raw
        } else {
            path.parent().unwrap_or(Path::new("/")).join(&raw)
        };
        if !resolved.exists() {
            return Ok(EntryKind::Dangling);
        }
        // 两边都要归一化后再比：目标侧保留末段（见 canon_but_last），
        // 仓库根则整体解析——仓库目录自己也可能是一条软链接（比如挂到外接盘）。
        let root = store.root.canonicalize().unwrap_or_else(|_| store.root.clone());
        let inside = canon_but_last(&resolved).starts_with(&root);
        return Ok(if inside { EntryKind::Managed } else { EntryKind::ForeignLink });
    }

    if !meta.is_dir() {
        // 非目录条目不参与（调用方已过滤，这里兜底）
        return Ok(EntryKind::Unmanaged);
    }

    // 真实目录：只有 manifest 记着「这是我们复制的」才认，否则一律当散落实体。
    // 宁可把自己的副本误判成 Unmanaged（后果是多问一次用户），
    // 也绝不能把用户的目录误判成自己的副本（后果是删掉别人的东西）。
    let dir = path.parent().unwrap_or(Path::new("/"));
    let Some(_rec) = manifest.copy_record(&name, dir) else {
        return Ok(EntryKind::Unmanaged);
    };

    let entity = store.entity(&name);
    if !entity.is_dir() {
        // 库里的实体没了，副本成了孤儿——按分叉处理，交给用户决定去留
        return Ok(EntryKind::Diverged);
    }
    let actual = hash_dir(path)?;
    let current = hash_dir(&entity)?;
    Ok(if actual == current { EntryKind::Copied } else { EntryKind::Diverged })
}

/// 扫描一个目标目录下的全部条目。目录不存在返回空列表，不算错误——
/// 矩阵里「目录待创建」的列本来就还没有内容。
pub fn scan_target(dir: &Path, store: &Store, manifest: &Manifest) -> Result<Vec<ScannedEntry>> {
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir)? {
        let e = e?;
        let name = e.file_name().to_string_lossy().into_owned();
        if is_ignored(&name) {
            continue;
        }
        let path = e.path();
        let meta = std::fs::symlink_metadata(&path)?;
        if !meta.is_dir() && !meta.file_type().is_symlink() {
            continue;
        }
        let kind = classify(&path, store, manifest)?;
        let target = if meta.file_type().is_symlink() {
            std::fs::read_link(&path).ok().map(|p| p.to_string_lossy().into_owned())
        } else {
            None
        };
        out.push(ScannedEntry {
            size: if meta.is_dir() && !meta.file_type().is_symlink() { dir_size(&path) } else { None },
            name,
            path: path.to_string_lossy().into_owned(),
            kind,
            target,
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

fn dir_size(p: &Path) -> Option<u64> {
    let mut n = 0u64;
    for e in walkdir::WalkDir::new(p).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if e.file_type().is_file() {
            n += e.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    Some(n)
}

/// 反查有哪些位置引用了库里的某个 skill（删除前必须先问清楚）。
pub fn backrefs(name: &str, dirs: &[PathBuf], store: &Store, manifest: &Manifest) -> Vec<(PathBuf, EntryKind)> {
    let mut out = Vec::new();
    for dir in dirs {
        let p = dir.join(name);
        if std::fs::symlink_metadata(&p).is_err() {
            continue;
        }
        if let Ok(k @ (EntryKind::Managed | EntryKind::Copied | EntryKind::Diverged)) =
            classify(&p, store, manifest)
        {
            out.push((dir.clone(), k));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::store::InstallMode;

    struct Fx {
        _t: tempfile::TempDir,
        store: Store,
        target: PathBuf,
        manifest: Manifest,
    }

    fn fx() -> Fx {
        let t = tempfile::tempdir().unwrap();
        let store = Store::new(t.path().join("store"));
        store.init().unwrap();
        let e = store.entity("demo");
        std::fs::create_dir_all(&e).unwrap();
        std::fs::write(e.join("SKILL.md"), "v1").unwrap();
        let target = t.path().join("home/.claude/skills");
        std::fs::create_dir_all(&target).unwrap();
        Fx { _t: t, store, target, manifest: Manifest::default() }
    }

    #[test]
    fn symlink_into_store_is_managed() {
        let f = fx();
        let link = f.target.join("demo");
        std::os::unix::fs::symlink(f.store.entity("demo"), &link).unwrap();
        assert_eq!(classify(&link, &f.store, &f.manifest).unwrap(), EntryKind::Managed);
    }

    /// 库内实体允许自己是一条软链接（把库外的目录引用进库）。
    /// 指向它的链接照样归本工具管，否则界面会显示「指向库外」且怎么点都不变。
    #[test]
    fn symlink_to_a_referenced_entity_is_still_managed() {
        let f = fx();
        let outside = f._t.path().join("outside/demo");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("SKILL.md"), "v1").unwrap();
        let entity = f.store.entity("ref");
        std::os::unix::fs::symlink(&outside, &entity).unwrap();

        let link = f.target.join("ref");
        std::os::unix::fs::symlink(&entity, &link).unwrap();
        assert_eq!(classify(&link, &f.store, &f.manifest).unwrap(), EntryKind::Managed);
    }

    /// 仓库根自己是软链接时（比如把库挂到外接盘），归属判断同样要成立。
    #[test]
    fn store_root_may_itself_be_a_symlink() {
        let t = tempfile::tempdir().unwrap();
        let real_root = t.path().join("real-store");
        std::fs::create_dir_all(real_root.join("demo")).unwrap();
        std::fs::write(real_root.join("demo/SKILL.md"), "v1").unwrap();
        let aliased = t.path().join("store-alias");
        std::os::unix::fs::symlink(&real_root, &aliased).unwrap();

        let store = Store::new(aliased);
        let target = t.path().join("target");
        std::fs::create_dir_all(&target).unwrap();
        let link = target.join("demo");
        std::os::unix::fs::symlink(store.entity("demo"), &link).unwrap();
        assert_eq!(classify(&link, &store, &Manifest::default()).unwrap(), EntryKind::Managed);
    }

    /// 放宽末段解析不能顺带把库外的链接也认成自己人。
    #[test]
    fn a_link_to_an_outside_alias_of_a_store_entity_is_still_foreign() {
        let f = fx();
        // 库外放一条指向库内实体的软链接，再让目标目录指向这条库外的链接
        let alias = f._t.path().join("alias");
        std::os::unix::fs::symlink(f.store.entity("demo"), &alias).unwrap();
        let link = f.target.join("demo");
        std::os::unix::fs::symlink(&alias, &link).unwrap();
        assert_eq!(classify(&link, &f.store, &f.manifest).unwrap(), EntryKind::ForeignLink);
    }

    #[test]
    fn symlink_outside_store_is_foreign() {
        let f = fx();
        let elsewhere = f.store.root.parent().unwrap().join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        let link = f.target.join("demo");
        std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
        assert_eq!(classify(&link, &f.store, &f.manifest).unwrap(), EntryKind::ForeignLink);
    }

    #[test]
    fn broken_symlink_is_dangling() {
        let f = fx();
        let link = f.target.join("demo");
        std::os::unix::fs::symlink(f.store.root.join("gone"), &link).unwrap();
        assert_eq!(classify(&link, &f.store, &f.manifest).unwrap(), EntryKind::Dangling);
    }

    #[test]
    fn real_dir_without_record_is_unmanaged() {
        let f = fx();
        let d = f.target.join("demo");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), "v1").unwrap();
        // 内容与库里一模一样也不算 Copied——没有账本记录就不是我们放的
        assert_eq!(classify(&d, &f.store, &f.manifest).unwrap(), EntryKind::Unmanaged);
    }

    #[test]
    fn recorded_copy_matching_store_is_copied() {
        let mut f = fx();
        let d = f.target.join("demo");
        crate::core::store::copy_dir(&f.store.entity("demo"), &d).unwrap();
        f.manifest.put_copy("demo", &f.target, hash_dir(&d).unwrap());
        assert_eq!(classify(&d, &f.store, &f.manifest).unwrap(), EntryKind::Copied);
    }

    #[test]
    fn locally_edited_copy_is_diverged() {
        let mut f = fx();
        let d = f.target.join("demo");
        crate::core::store::copy_dir(&f.store.entity("demo"), &d).unwrap();
        f.manifest.put_copy("demo", &f.target, hash_dir(&d).unwrap());
        std::fs::write(d.join("SKILL.md"), "本地改过").unwrap();
        assert_eq!(classify(&d, &f.store, &f.manifest).unwrap(), EntryKind::Diverged);
    }

    #[test]
    fn store_update_makes_existing_copies_diverged() {
        let mut f = fx();
        let d = f.target.join("demo");
        crate::core::store::copy_dir(&f.store.entity("demo"), &d).unwrap();
        f.manifest.put_copy("demo", &f.target, hash_dir(&d).unwrap());
        // 副本没动，是库里升级了 —— 同样属于分叉，必须让用户看见
        std::fs::write(f.store.entity("demo").join("SKILL.md"), "v2").unwrap();
        assert_eq!(classify(&d, &f.store, &f.manifest).unwrap(), EntryKind::Diverged);
    }

    #[test]
    fn scan_skips_ds_store_and_files() {
        let f = fx();
        std::fs::write(f.target.join(".DS_Store"), "junk").unwrap();
        std::fs::write(f.target.join("README.md"), "x").unwrap();
        std::os::unix::fs::symlink(f.store.entity("demo"), f.target.join("demo")).unwrap();
        let got = scan_target(&f.target, &f.store, &f.manifest).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "demo");
    }

    #[test]
    fn scan_of_missing_dir_is_empty_not_error() {
        let f = fx();
        assert!(scan_target(&f.target.join("nope"), &f.store, &f.manifest).unwrap().is_empty());
    }

    #[test]
    fn backrefs_finds_both_links_and_copies() {
        let mut f = fx();
        let other = f.target.parent().unwrap().join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::os::unix::fs::symlink(f.store.entity("demo"), f.target.join("demo")).unwrap();
        crate::core::store::copy_dir(&f.store.entity("demo"), &other.join("demo")).unwrap();
        f.manifest.put_copy("demo", &other, hash_dir(&other.join("demo")).unwrap());

        let refs = backrefs("demo", &[f.target.clone(), other.clone()], &f.store, &f.manifest);
        assert_eq!(refs.len(), 2);
        assert!(refs.iter().any(|(_, k)| *k == EntryKind::Managed));
        assert!(refs.iter().any(|(_, k)| *k == EntryKind::Copied));
    }

    #[test]
    fn install_mode_serializes_lowercase_for_the_ui() {
        assert_eq!(serde_json::to_string(&InstallMode::Symlink).unwrap(), "\"symlink\"");
        assert_eq!(serde_json::to_string(&InstallMode::Copy).unwrap(), "\"copy\"");
    }
}
