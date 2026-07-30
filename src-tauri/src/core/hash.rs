use crate::core::error::Result;
use sha2::{Digest, Sha256};
use std::path::Path;
use walkdir::WalkDir;

/// 目录内容哈希：按相对路径排序后，把「路径 + 内容」依次喂给 sha256。
///
/// 路径本身要入哈希，否则重命名文件不会改变哈希。
/// 这是判断「副本与仓库实体是否一致」的唯一依据（scan.rs 的 Copied/Diverged 分界）。
pub fn hash_dir(dir: &Path) -> Result<String> {
    let mut entries: Vec<(String, std::path::PathBuf)> = Vec::new();
    for e in WalkDir::new(dir).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if !e.file_type().is_file() {
            continue;
        }
        let name = e.file_name().to_string_lossy();
        if name == ".DS_Store" {
            continue;
        }
        let rel = e
            .path()
            .strip_prefix(dir)
            .unwrap_or(e.path())
            .to_string_lossy()
            .replace('\\', "/");
        entries.push((rel, e.path().to_path_buf()));
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));

    let mut h = Sha256::new();
    for (rel, path) in entries {
        h.update(rel.as_bytes());
        h.update([0u8]);
        let bytes = std::fs::read(&path)?;
        h.update((bytes.len() as u64).to_le_bytes());
        h.update(&bytes);
    }
    Ok(hex::encode(h.finalize()))
}

/// 界面上只显示前 7 位，和 git 短哈希一个习惯。
pub fn short(h: &str) -> String {
    h.chars().take(7).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn skill(dir: &Path, body: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("SKILL.md"), body).unwrap();
    }

    #[test]
    fn same_content_same_hash_regardless_of_location() {
        let t = tempfile::tempdir().unwrap();
        skill(&t.path().join("a"), "hello");
        skill(&t.path().join("b"), "hello");
        assert_eq!(hash_dir(&t.path().join("a")).unwrap(), hash_dir(&t.path().join("b")).unwrap());
    }

    #[test]
    fn content_change_changes_hash() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("a");
        skill(&d, "hello");
        let before = hash_dir(&d).unwrap();
        fs::write(d.join("SKILL.md"), "hello world").unwrap();
        assert_ne!(before, hash_dir(&d).unwrap());
    }

    #[test]
    fn rename_changes_hash_even_with_identical_bytes() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("a");
        skill(&d, "x");
        let before = hash_dir(&d).unwrap();
        fs::rename(d.join("SKILL.md"), d.join("OTHER.md")).unwrap();
        assert_ne!(before, hash_dir(&d).unwrap(), "路径没有参与哈希");
    }

    #[test]
    fn ds_store_is_ignored() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("a");
        skill(&d, "x");
        let before = hash_dir(&d).unwrap();
        fs::write(d.join(".DS_Store"), "junk").unwrap();
        assert_eq!(before, hash_dir(&d).unwrap(), "macOS 的 .DS_Store 不该影响一致性判断");
    }
}
