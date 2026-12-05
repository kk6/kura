use std::fs;
use std::io::Read;
use std::path::Path;

use crate::clip;
use crate::fileops::{self, OnConflict, Request};
use crate::library::{Library, UNCATEGORIZED_DIR};
use crate::skipped::apply_none;

pub const GATHER: &str = "gather_clip";

pub fn loose_clips(root: &Path) -> Result<Vec<String>, String> {
    let entries = fs::read_dir(root)
        .map_err(|e| format!("フォルダを読めません（{}、{e}）", root.display()))?;
    let mut names = vec![];
    for entry in entries {
        let entry =
            entry.map_err(|e| format!("フォルダを読めません（{}、{e}）", root.display()))?;
        let name = fileops::nfc(&entry.file_name());
        if name.starts_with('.') || !entry.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let mut head = [0u8; 8];
        let n = fs::File::open(entry.path())
            .and_then(|mut f| f.read(&mut head))
            .map_err(|e| format!("{name} を読めません（{e}）"))?;
        if clip::is_clip(&head[..n]) {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

pub fn gather(lib: &mut Library) -> Vec<String> {
    let names = match loose_clips(&lib.root) {
        Ok(names) => names,
        Err(e) => return vec![e],
    };
    names
        .iter()
        .filter_map(|name| {
            fileops::transfer(
                lib,
                Request {
                    kind: GATHER,
                    target_id: None,
                    copy: false,
                    src: Path::new(name),
                    dst_dir: Path::new(UNCATEGORIZED_DIR),
                    name,
                    on_conflict: OnConflict::Number,
                },
                &apply_none,
            )
            .err()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::library::{self, Kind, UNCATEGORIZED_DIR};
    use crate::sync::tests::{id_of, scan};

    fn clip(width: f64) -> Vec<u8> {
        crate::clip::tests::file((width, 200.0), &crate::clip::tests::png(4, 4, [1, 2, 3]))
    }

    fn work_folder() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.clip"), clip(100.0)).unwrap();
        fs::write(
            dir.path().join("書き出し.png"),
            crate::clip::tests::png(4, 4, [0, 0, 0]),
        )
        .unwrap();
        fs::write(dir.path().join("名前だけ.clip"), b"not a clip").unwrap();
        fs::create_dir(dir.path().join("作品")).unwrap();
        fs::write(dir.path().join("作品/b.clip"), clip(300.0)).unwrap();
        dir
    }

    #[test]
    fn 直下にある中身がclipのファイルだけを数える() {
        let dir = work_folder();

        assert_eq!(loose_clips(dir.path()).unwrap(), ["a.clip"]);
    }

    #[test]
    fn 直下のclipを未分類へ移しサブフォルダはカテゴリとして登録される() {
        let dir = work_folder();
        fs::create_dir(dir.path().join(UNCATEGORIZED_DIR)).unwrap();
        fs::write(dir.path().join(UNCATEGORIZED_DIR).join("a.clip"), b"old").unwrap();
        let mut lib = library::create(dir.path(), Kind::Clip).unwrap();

        assert!(gather(&mut lib).is_empty());

        assert!(!dir.path().join("a.clip").exists());
        assert_eq!(
            fs::read(dir.path().join(UNCATEGORIZED_DIR).join("a (2).clip")).unwrap(),
            clip(100.0)
        );
        assert!(dir.path().join("書き出し.png").is_file());
        let pending: i64 = lib
            .conn
            .query_row("SELECT count(*) FROM pending_ops", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pending, 0);

        let r = scan(&mut lib).unwrap();

        assert_eq!(r.added, 2);
        let category = |name: &str| -> Option<String> {
            lib.conn
                .query_row(
                    "SELECT c.name FROM images i LEFT JOIN categories c ON c.id = i.category_id
                     WHERE i.id = ?1",
                    [id_of(&lib, name)],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(category("a (2).clip"), None);
        assert_eq!(category("b.clip").as_deref(), Some("作品"));
    }
}
