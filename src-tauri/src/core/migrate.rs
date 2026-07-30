use crate::core::error::{Error, IoContext, Result};
use crate::core::store::{copy_dir, Manifest, SkillMeta, Store};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateResult {
    pub name: String,
    pub backup: Option<String>,
    pub backfilled: bool,
}

/// 把散落在 agent 目录里的实体迁进仓库。
///
/// 只在用户逐条点确认时调用——绝不批量自动处理。这些目录是用户既有的资产，
/// 搬错一个就是数据损失，所以每一步都可回滚，且库中重名时宁可报错也不覆盖。
pub fn migrate(
    store: &Store,
    from: &Path,
    new_name: &str,
    backfill_link: bool,
    backup_dir: Option<&Path>,
    manifest: &mut Manifest,
) -> Result<MigrateResult> {
    let meta = std::fs::symlink_metadata(from).ctx(&format!("读取 {}", from.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(Error::Other(format!("{} 不是真实目录，无需迁移", from.display())));
    }
    if new_name.trim().is_empty() || new_name.contains('/') {
        return Err(Error::Other(format!("入库名称 {new_name} 不合法")));
    }
    // 重名只给「改名入库」或「取消」，不提供覆盖——覆盖等于悄悄丢掉一份
    if store.has(new_name) {
        return Err(Error::NameTaken(new_name.into()));
    }
    store.init()?;

    // ① 备份（可选）
    let backup = match backup_dir {
        Some(root) => {
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
            let dst = root.join(stamp).join(new_name);
            copy_dir(from, &dst).ctx("备份原目录")?;
            Some(dst)
        }
        None => None,
    };

    // ② 移动到仓库。跨设备时 rename 会失败，退化为「复制 + 删源」
    let dst = store.entity(new_name);
    if let Err(_e) = std::fs::rename(from, &dst) {
        copy_dir(from, &dst).ctx("复制进仓库")?;
        if let Err(e) = std::fs::remove_dir_all(from) {
            // 源没删掉就等于没迁移，把刚复制进去的撤掉，保持原状
            let _ = std::fs::remove_dir_all(&dst);
            return Err(Error::Io(format!("移动失败且无法清理原目录，已回滚：{e}")));
        }
    }

    // ③ 原位置回填软链接，让 agent 完全无感知
    let mut backfilled = false;
    if backfill_link {
        match crate::core::platform::make_link(&dst, from) {
            Ok(()) => {
                // 校验链接确实可解析，否则等于给 agent 留了个坑
                if std::fs::read_dir(from).is_ok() {
                    backfilled = true;
                } else {
                    let _ = std::fs::remove_file(from);
                    let _ = std::fs::rename(&dst, from);
                    return Err(Error::Other("回填的软链接无法解析，已把实体放回原处".into()));
                }
            }
            Err(e) => {
                let _ = std::fs::rename(&dst, from);
                return Err(Error::Io(format!("回填软链接失败，已把实体放回原处：{e}")));
            }
        }
    }

    // ④ 记账。本地迁移进来的没有远端来源，source 记 None，
    //    界面上显示为「本地」，更新时也会如实说「无法检查更新」。
    manifest.skills.insert(
        new_name.to_string(),
        SkillMeta {
            source: None,
            source_type: Some("local".into()),
            computed_hash: crate::core::hash::hash_dir(&dst).ok(),
            installed_at: Some(crate::core::store::now()),
            updated_at: Some(crate::core::store::today()),
            skill_path: None,
        },
    );
    store.save_manifest(manifest)?;

    Ok(MigrateResult {
        name: new_name.to_string(),
        backup: backup.map(|p| p.to_string_lossy().into_owned()),
        backfilled,
    })
}

/// 建议的入库名：库里已有同名就加 `-local` 后缀，再冲突就编号。
pub fn suggest_name(store: &Store, name: &str) -> String {
    if !store.has(name) {
        return name.to_string();
    }
    let candidate = format!("{name}-local");
    if !store.has(&candidate) {
        return candidate;
    }
    (2..)
        .map(|i| format!("{name}-local-{i}"))
        .find(|c| !store.has(c))
        .unwrap_or_else(|| format!("{name}-local"))
}

pub fn backup_root(app_data: &Path) -> PathBuf {
    app_data.join("backups")
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fx {
        _t: tempfile::TempDir,
        store: Store,
        agent_dir: PathBuf,
        m: Manifest,
    }

    fn fx() -> Fx {
        let t = tempfile::tempdir().unwrap();
        let store = Store::new(t.path().join("store"));
        store.init().unwrap();
        let agent_dir = t.path().join("home/.claude/skills");
        std::fs::create_dir_all(&agent_dir).unwrap();
        Fx { _t: t, store, agent_dir, m: Manifest::default() }
    }

    fn scatter(f: &Fx, name: &str, body: &str) -> PathBuf {
        let p = f.agent_dir.join(name);
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("SKILL.md"), body).unwrap();
        p
    }

    #[test]
    fn moves_entity_into_store_and_backfills_a_working_link() {
        let mut f = fx();
        let src = scatter(&f, "analysis", "内容");
        let r = migrate(&f.store, &src, "analysis", true, None, &mut f.m).unwrap();

        assert!(r.backfilled);
        assert_eq!(std::fs::read_to_string(f.store.entity("analysis").join("SKILL.md")).unwrap(), "内容");
        // 原位置现在是软链接，agent 读起来毫无变化
        assert!(std::fs::symlink_metadata(&src).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(src.join("SKILL.md")).unwrap(), "内容");
        assert_eq!(f.m.skills["analysis"].source, None, "本地迁移没有远端来源");
    }

    #[test]
    fn keeps_a_backup_when_asked() {
        let mut f = fx();
        let src = scatter(&f, "analysis", "内容");
        let backups = f._t.path().join("backups");
        let r = migrate(&f.store, &src, "analysis", true, Some(&backups), &mut f.m).unwrap();
        let b = PathBuf::from(r.backup.expect("应当留下备份"));
        assert_eq!(std::fs::read_to_string(b.join("SKILL.md")).unwrap(), "内容");
    }

    #[test]
    fn refuses_to_overwrite_a_same_named_store_entity() {
        let mut f = fx();
        std::fs::create_dir_all(f.store.entity("analysis")).unwrap();
        std::fs::write(f.store.entity("analysis").join("SKILL.md"), "库里原有的").unwrap();
        let src = scatter(&f, "analysis", "散落的");

        let err = migrate(&f.store, &src, "analysis", true, None, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::NameTaken(_)), "{err}");
        // 两边都必须完好
        assert_eq!(std::fs::read_to_string(f.store.entity("analysis").join("SKILL.md")).unwrap(), "库里原有的");
        assert_eq!(std::fs::read_to_string(src.join("SKILL.md")).unwrap(), "散落的");
    }

    #[test]
    fn renaming_lets_a_duplicate_in() {
        let mut f = fx();
        std::fs::create_dir_all(f.store.entity("verify-change")).unwrap();
        let src = scatter(&f, "verify-change", "散落的");
        assert_eq!(suggest_name(&f.store, "verify-change"), "verify-change-local");

        migrate(&f.store, &src, "verify-change-local", true, None, &mut f.m).unwrap();
        assert!(f.store.has("verify-change-local"));
    }

    #[test]
    fn refuses_to_migrate_a_symlink() {
        let mut f = fx();
        std::fs::create_dir_all(f.store.entity("x")).unwrap();
        let link = f.agent_dir.join("x");
        std::os::unix::fs::symlink(f.store.entity("x"), &link).unwrap();
        assert!(migrate(&f.store, &link, "x2", true, None, &mut f.m).is_err());
    }

    #[test]
    fn can_migrate_without_backfilling() {
        let mut f = fx();
        let src = scatter(&f, "solo", "内容");
        let r = migrate(&f.store, &src, "solo", false, None, &mut f.m).unwrap();
        assert!(!r.backfilled);
        assert!(std::fs::symlink_metadata(&src).is_err(), "没勾回填就不该留下任何东西");
        assert!(f.store.has("solo"));
    }
}
