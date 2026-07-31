use crate::core::error::{Error, IoContext, Result};
use crate::core::hash::hash_dir;
use crate::core::platform;
use crate::core::scan::{classify, EntryKind};
use crate::core::store::{copy_dir, InstallMode, Manifest, Store};
use std::path::Path;

/// 安全红线：只有 symlink 才允许 `remove_file`。
/// 任何经 `symlink_metadata` 判定为真实目录的路径一律拒绝，宁可报错也不删。
fn remove_link_only(path: &Path) -> Result<()> {
    let meta = std::fs::symlink_metadata(path)?;
    if !meta.file_type().is_symlink() {
        return Err(Error::RefuseDeleteRealDir(path.display().to_string()));
    }
    platform::remove_link(path).ctx("删除软链接")
}

/// 删除本工具记录在册的副本。调用前必须已确认 manifest 里有这条记录——
/// 没有记录的真实目录属于用户资产，只能走「散落 skill」页的迁移流程。
fn remove_recorded_copy(path: &Path, name: &str, dir: &Path, manifest: &Manifest) -> Result<()> {
    if manifest.copy_record(name, dir).is_none() {
        return Err(Error::RefuseDeleteRealDir(path.display().to_string()));
    }
    let meta = std::fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return std::fs::remove_file(path).ctx("删除软链接");
    }
    std::fs::remove_dir_all(path).ctx("删除副本")
}

/// 幂等安装。已经是想要的状态就直接返回 Ok，不做任何写操作。
pub fn install(
    store: &Store,
    name: &str,
    dir: &Path,
    mode: InstallMode,
    manifest: &mut Manifest,
) -> Result<()> {
    let entity = store.entity(name);
    if !entity.is_dir() {
        return Err(Error::NoSuchSkill(name.into()));
    }
    let target = dir.join(name);

    if std::fs::symlink_metadata(&target).is_ok() {
        match classify(&target, store, manifest)? {
            // 已经是指向本库的软链接，正是想要的结果
            EntryKind::Managed if mode == InstallMode::Symlink => return Ok(()),
            EntryKind::Copied if mode == InstallMode::Copy => return Ok(()),
            // 分叉的副本不能被静默覆盖，两边都可能有用户的改动
            EntryKind::Diverged => {
                return Err(Error::Diverged(name.into(), dir.display().to_string()))
            }
            // 指向别处的链接 / 失效链接：由本工具接管，重建即可
            EntryKind::Managed | EntryKind::ForeignLink | EntryKind::Dangling => {
                remove_link_only(&target)?;
            }
            EntryKind::Copied => remove_recorded_copy(&target, name, dir, manifest)?,
            // 真实目录且无记录 —— 用户自己的东西，拒绝覆盖
            EntryKind::Unmanaged => return Err(Error::Conflict(target.display().to_string())),
        }
    }

    std::fs::create_dir_all(dir).ctx(&format!("创建目标目录 {}", dir.display()))?;
    match mode {
        InstallMode::Symlink => {
            // 库是中立目录、与目标不共享父树，相对链没有意义，一律绝对路径
            platform::make_link(&entity, &target).ctx("创建软链接")?;
            manifest.drop_install(name, dir);
        }
        InstallMode::Copy => {
            copy_dir(&entity, &target).ctx("复制到目标目录")?;
            manifest.put_copy(name, dir, hash_dir(&target)?);
        }
    }
    Ok(())
}

/// 卸载。软链接直接删；副本必须在册才删；真实目录一律拒绝。
pub fn uninstall(store: &Store, name: &str, dir: &Path, manifest: &mut Manifest) -> Result<()> {
    let target = dir.join(name);
    if std::fs::symlink_metadata(&target).is_err() {
        manifest.drop_install(name, dir);
        return Ok(()); // 本来就没有，幂等
    }
    match classify(&target, store, manifest)? {
        EntryKind::Managed | EntryKind::ForeignLink | EntryKind::Dangling => {
            remove_link_only(&target)?
        }
        EntryKind::Copied | EntryKind::Diverged => {
            remove_recorded_copy(&target, name, dir, manifest)?
        }
        EntryKind::Unmanaged => return Err(Error::RefuseDeleteRealDir(target.display().to_string())),
    }
    manifest.drop_install(name, dir);
    Ok(())
}

/// 切换安装方式。分叉状态下必须报错——切换必然要覆盖其中一边，会丢改动。
/// 这个判断放在这里而不是只在 UI 里做：命令层是唯一的真相来源。
pub fn switch_mode(
    store: &Store,
    name: &str,
    dir: &Path,
    mode: InstallMode,
    manifest: &mut Manifest,
) -> Result<()> {
    let target = dir.join(name);
    if std::fs::symlink_metadata(&target).is_ok()
        && classify(&target, store, manifest)? == EntryKind::Diverged
    {
        return Err(Error::Diverged(name.into(), dir.display().to_string()));
    }
    uninstall(store, name, dir, manifest)?;
    install(store, name, dir, mode, manifest)
}

/// 用仓库版本覆盖本地副本，消除分叉。这是分叉状态下唯一被允许的写操作，
/// 且必须由用户显式选择——升级时绝不能顺手替用户做掉。
pub fn overwrite_copy(store: &Store, name: &str, dir: &Path, manifest: &mut Manifest) -> Result<()> {
    let entity = store.entity(name);
    if !entity.is_dir() {
        return Err(Error::NoSuchSkill(name.into()));
    }
    let target = dir.join(name);
    if std::fs::symlink_metadata(&target).is_ok() {
        // 只有在册的副本才允许被覆盖
        remove_recorded_copy(&target, name, dir, manifest)?;
    }
    copy_dir(&entity, &target).ctx("重新复制")?;
    manifest.put_copy(name, dir, hash_dir(&target)?);
    Ok(())
}

/// 清理目标目录下的失效软链接，返回清掉的数量。
pub fn clean_dangling(dir: &Path, store: &Store, manifest: &Manifest) -> Result<u32> {
    let mut n = 0;
    for e in crate::core::scan::scan_target(dir, store, manifest)? {
        if e.kind == EntryKind::Dangling {
            remove_link_only(Path::new(&e.path))?;
            n += 1;
        }
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fx {
        _t: tempfile::TempDir,
        store: Store,
        dir: std::path::PathBuf,
        m: Manifest,
    }

    fn fx() -> Fx {
        let t = tempfile::tempdir().unwrap();
        let store = Store::new(t.path().join("store"));
        store.init().unwrap();
        let e = store.entity("demo");
        std::fs::create_dir_all(&e).unwrap();
        std::fs::write(e.join("SKILL.md"), "v1").unwrap();
        let dir = t.path().join("home/.claude/skills");
        Fx { _t: t, store, dir, m: Manifest::default() }
    }

    #[test]
    fn symlink_install_creates_absolute_link_and_is_idempotent() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        let link = f.dir.join("demo");
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_link(&link).unwrap(), f.store.entity("demo"));
        assert!(std::fs::read_link(&link).unwrap().is_absolute());

        // 再装一次不应报错，也不应改变结果
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        assert_eq!(std::fs::read_link(&link).unwrap(), f.store.entity("demo"));
    }

    #[test]
    fn copy_install_records_hash_in_manifest() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        let target = f.dir.join("demo");
        assert!(!std::fs::symlink_metadata(&target).unwrap().file_type().is_symlink());
        let rec = f.m.copy_record("demo", &f.dir).expect("副本必须记进 manifest，否则日后无法识别");
        assert_eq!(rec.copied_hash.as_deref(), Some(hash_dir(&target).unwrap().as_str()));
    }

    #[test]
    fn install_refuses_to_overwrite_an_unmanaged_real_dir() {
        let mut f = fx();
        let squatter = f.dir.join("demo");
        std::fs::create_dir_all(&squatter).unwrap();
        std::fs::write(squatter.join("SKILL.md"), "用户自己的内容").unwrap();

        let err = install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::Conflict(_)), "{err}");
        // 用户的内容必须原封不动
        assert_eq!(std::fs::read_to_string(squatter.join("SKILL.md")).unwrap(), "用户自己的内容");
    }

    #[test]
    fn uninstall_refuses_to_delete_a_real_dir() {
        let mut f = fx();
        let d = f.dir.join("demo");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), "别删我").unwrap();

        let err = uninstall(&f.store, "demo", &f.dir, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::RefuseDeleteRealDir(_)), "{err}");
        assert!(d.join("SKILL.md").exists());
    }

    #[test]
    fn uninstall_removes_link_but_never_the_store_entity() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        uninstall(&f.store, "demo", &f.dir, &mut f.m).unwrap();
        assert!(std::fs::symlink_metadata(f.dir.join("demo")).is_err());
        assert!(f.store.entity("demo").join("SKILL.md").exists(), "断链不得波及库内实体");
    }

    #[test]
    fn uninstall_is_idempotent_when_nothing_is_installed() {
        let mut f = fx();
        uninstall(&f.store, "demo", &f.dir, &mut f.m).unwrap();
    }

    #[test]
    fn switch_symlink_to_copy_and_back() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();

        switch_mode(&f.store, "demo", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        let t = f.dir.join("demo");
        assert!(!std::fs::symlink_metadata(&t).unwrap().file_type().is_symlink());
        assert!(f.m.copy_record("demo", &f.dir).is_some());

        switch_mode(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        assert!(std::fs::symlink_metadata(&t).unwrap().file_type().is_symlink());
        assert!(f.m.copy_record("demo", &f.dir).is_none(), "改回软链后不该还留着副本记录");
    }

    #[test]
    fn switch_mode_errors_when_diverged_instead_of_overwriting() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        let local = f.dir.join("demo/SKILL.md");
        std::fs::write(&local, "本地精心改过的内容").unwrap();

        let err = switch_mode(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::Diverged(_, _)), "{err}");
        // 报错之后本地改动必须还在——这正是禁止切换的意义
        assert_eq!(std::fs::read_to_string(&local).unwrap(), "本地精心改过的内容");
    }

    #[test]
    fn install_over_a_diverged_copy_also_errors() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        std::fs::write(f.dir.join("demo/SKILL.md"), "改过").unwrap();
        let err = install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::Diverged(_, _)), "{err}");
    }

    #[test]
    fn overwrite_copy_clears_divergence() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        std::fs::write(f.dir.join("demo/SKILL.md"), "改过").unwrap();
        assert_eq!(classify(&f.dir.join("demo"), &f.store, &f.m).unwrap(), EntryKind::Diverged);

        overwrite_copy(&f.store, "demo", &f.dir, &mut f.m).unwrap();
        assert_eq!(classify(&f.dir.join("demo"), &f.store, &f.m).unwrap(), EntryKind::Copied);
        assert_eq!(std::fs::read_to_string(f.dir.join("demo/SKILL.md")).unwrap(), "v1");
        // 消除分叉后就可以正常切换了
        switch_mode(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
    }

    #[test]
    fn overwrite_refuses_an_unrecorded_real_dir() {
        let mut f = fx();
        let d = f.dir.join("demo");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SKILL.md"), "用户的").unwrap();
        let err = overwrite_copy(&f.store, "demo", &f.dir, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::RefuseDeleteRealDir(_)), "{err}");
        assert_eq!(std::fs::read_to_string(d.join("SKILL.md")).unwrap(), "用户的");
    }

    #[test]
    fn store_upgrade_flows_to_symlinks_but_not_copies() {
        let mut f = fx();
        let linked = f.dir.join("demo");
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        let copy_dir_path = f.dir.parent().unwrap().join("copies");
        install(&f.store, "demo", &copy_dir_path, InstallMode::Copy, &mut f.m).unwrap();

        // 模拟一次升级：原地换掉库里的实体
        let fresh = f._t.path().join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        std::fs::write(fresh.join("SKILL.md"), "v2").unwrap();
        f.store.atomic_replace("demo", &fresh).unwrap();

        // 软链接自动跟上，无需重建
        assert_eq!(std::fs::read_to_string(linked.join("SKILL.md")).unwrap(), "v2");
        // 副本停在旧版，并且必须被标成分叉而不是被偷偷覆盖
        assert_eq!(std::fs::read_to_string(copy_dir_path.join("demo/SKILL.md")).unwrap(), "v1");
        assert_eq!(
            classify(&copy_dir_path.join("demo"), &f.store, &f.m).unwrap(),
            EntryKind::Diverged
        );
    }

    #[test]
    fn clean_dangling_removes_only_broken_links() {
        let mut f = fx();
        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        std::os::unix::fs::symlink(f.store.root.join("gone"), f.dir.join("broken")).unwrap();
        let real = f.dir.join("real");
        std::fs::create_dir_all(&real).unwrap();

        assert_eq!(clean_dangling(&f.dir, &f.store, &f.m).unwrap(), 1);
        assert!(std::fs::symlink_metadata(f.dir.join("broken")).is_err());
        assert!(std::fs::symlink_metadata(f.dir.join("demo")).is_ok());
        assert!(real.is_dir());
    }

    #[test]
    fn install_replaces_a_foreign_link() {
        let mut f = fx();
        let elsewhere = f._t.path().join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::create_dir_all(&f.dir).unwrap();
        std::os::unix::fs::symlink(&elsewhere, f.dir.join("demo")).unwrap();

        install(&f.store, "demo", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        assert_eq!(std::fs::read_link(f.dir.join("demo")).unwrap(), f.store.entity("demo"));
    }

    /// 把库外的目录软链进库（引用式入库），此后链接、复制、切换、卸载都得照常工作。
    /// 这条回路曾经全线失效：目标侧的链接被判成 ForeignLink，
    /// 于是每次「链接」都是删了重建，界面状态一直停在「指向库外」。
    #[test]
    fn a_referenced_entity_supports_the_whole_install_cycle() {
        let mut f = fx();
        let outside = f._t.path().join("outside/ref");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("SKILL.md"), "v1").unwrap();
        std::os::unix::fs::symlink(&outside, f.store.entity("ref")).unwrap();

        install(&f.store, "ref", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        let target = f.dir.join("ref");
        assert_eq!(classify(&target, &f.store, &f.m).unwrap(), EntryKind::Managed);
        // 幂等：第二次不该有任何写操作
        install(&f.store, "ref", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        assert_eq!(std::fs::read_link(&target).unwrap(), f.store.entity("ref"));

        switch_mode(&f.store, "ref", &f.dir, InstallMode::Copy, &mut f.m).unwrap();
        assert_eq!(classify(&target, &f.store, &f.m).unwrap(), EntryKind::Copied);
        assert_eq!(std::fs::read_to_string(target.join("SKILL.md")).unwrap(), "v1");

        switch_mode(&f.store, "ref", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        assert_eq!(classify(&target, &f.store, &f.m).unwrap(), EntryKind::Managed);

        uninstall(&f.store, "ref", &f.dir, &mut f.m).unwrap();
        assert!(std::fs::symlink_metadata(&target).is_err());
        // 断链绝不能波及被引用的源目录
        assert_eq!(std::fs::read_to_string(outside.join("SKILL.md")).unwrap(), "v1");
        assert!(std::fs::symlink_metadata(f.store.entity("ref")).is_ok(), "库内的引用不该被删掉");
    }

    /// 引用式实体的源头改了，软链接安装的位置立刻跟上；复制出去的那份则变成分叉。
    #[test]
    fn edits_at_the_referenced_source_flow_through_symlinks() {
        let mut f = fx();
        let outside = f._t.path().join("outside/ref");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("SKILL.md"), "v1").unwrap();
        std::os::unix::fs::symlink(&outside, f.store.entity("ref")).unwrap();

        install(&f.store, "ref", &f.dir, InstallMode::Symlink, &mut f.m).unwrap();
        let copies = f.dir.parent().unwrap().join("copies");
        install(&f.store, "ref", &copies, InstallMode::Copy, &mut f.m).unwrap();

        std::fs::write(outside.join("SKILL.md"), "v2").unwrap();
        assert_eq!(std::fs::read_to_string(f.dir.join("ref/SKILL.md")).unwrap(), "v2");
        assert_eq!(classify(&copies.join("ref"), &f.store, &f.m).unwrap(), EntryKind::Diverged);
    }

    #[test]
    fn installing_a_missing_skill_errors() {
        let mut f = fx();
        let err = install(&f.store, "nope", &f.dir, InstallMode::Symlink, &mut f.m).unwrap_err();
        assert!(matches!(err, Error::NoSuchSkill(_)), "{err}");
    }
}
