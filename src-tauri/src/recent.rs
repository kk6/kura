use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::library::Kind;

const MAX: usize = 10;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "Stored")]
pub struct Recent {
    pub path: PathBuf,
    pub kind: Option<Kind>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Stored {
    Path(PathBuf),
    Entry { path: PathBuf, kind: Option<Kind> },
}

impl From<Stored> for Recent {
    fn from(s: Stored) -> Self {
        match s {
            Stored::Path(path) => Recent { path, kind: None },
            Stored::Entry { path, kind } => Recent { path, kind },
        }
    }
}

pub fn load(file: &Path) -> Vec<Recent> {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn push(file: &Path, library: &Path, kind: Kind) -> std::io::Result<Vec<Recent>> {
    let mut list = load(file);
    list.retain(|r| r.path != library);
    list.insert(
        0,
        Recent {
            path: library.to_path_buf(),
            kind: Some(kind),
        },
    );
    list.truncate(MAX);
    crate::settings::write_json(file, &list)?;
    Ok(list)
}

pub fn remove(file: &Path, library: &Path) -> std::io::Result<Vec<Recent>> {
    let mut list = load(file);
    list.retain(|r| r.path != library);
    crate::settings::write_json(file, &list)?;
    Ok(list)
}

pub fn missing(list: &[Recent]) -> Vec<PathBuf> {
    list.iter()
        .filter(|r| !r.path.is_dir())
        .map(|r| r.path.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const IMAGE: Kind = Kind::Image;

    fn paths(list: &[Recent]) -> Vec<PathBuf> {
        list.iter().map(|r| r.path.clone()).collect()
    }

    #[test]
    fn 一覧のファイルがなければ空() {
        let dir = tempfile::tempdir().unwrap();
        assert!(load(&dir.path().join("recent.json")).is_empty());
    }

    #[test]
    fn 開いたライブラリを先頭に足し重複は除く() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("app/recent.json");

        push(&file, Path::new("/a"), IMAGE).unwrap();
        push(&file, Path::new("/b"), IMAGE).unwrap();
        push(&file, Path::new("/a"), IMAGE).unwrap();

        assert_eq!(
            paths(&load(&file)),
            [PathBuf::from("/a"), PathBuf::from("/b")]
        );
    }

    #[test]
    fn 一覧は上限の件数までにする() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        for i in 0..MAX + 3 {
            push(&file, Path::new(&format!("/{i}")), IMAGE).unwrap();
        }

        let list = load(&file);

        assert_eq!(list.len(), MAX);
        assert_eq!(list[0].path, PathBuf::from(format!("/{}", MAX + 2)));
    }

    #[test]
    fn 存在しないパスも一覧に残す() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        push(
            &file,
            Path::new("/Volumes/外したドライブ/ライブラリ"),
            IMAGE,
        )
        .unwrap();
        push(&file, dir.path(), IMAGE).unwrap();

        assert_eq!(load(&file).len(), 2);
    }

    #[test]
    fn 壊れた一覧のファイルは空として扱い次の保存で直す() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        fs::write(&file, "{壊れた").unwrap();

        assert!(load(&file).is_empty());
        push(&file, Path::new("/a"), IMAGE).unwrap();
        assert_eq!(paths(&load(&file)), [PathBuf::from("/a")]);
    }

    #[test]
    fn 一覧から外すと履歴だけが変わりフォルダは残る() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        let library = dir.path().join("ライブラリ");
        fs::create_dir(&library).unwrap();
        push(&file, &library, IMAGE).unwrap();
        push(
            &file,
            Path::new("/Volumes/外したドライブ/ライブラリ"),
            IMAGE,
        )
        .unwrap();

        let list = remove(&file, Path::new("/Volumes/外したドライブ/ライブラリ")).unwrap();

        assert_eq!(paths(&list), [library.clone()]);
        assert_eq!(paths(&load(&file)), [library.clone()]);
        assert!(library.is_dir());
        push(
            &file,
            Path::new("/Volumes/外したドライブ/ライブラリ"),
            IMAGE,
        )
        .unwrap();
        assert_eq!(load(&file).len(), 2);
    }

    #[test]
    fn フォルダがないライブラリだけを見つからないとする() {
        let dir = tempfile::tempdir().unwrap();
        let gone = PathBuf::from("/Volumes/外したドライブ/ライブラリ");
        let entry = |path: PathBuf| Recent { path, kind: None };
        assert_eq!(
            missing(&[entry(dir.path().to_path_buf()), entry(gone.clone())]),
            [gone]
        );
    }

    #[test]
    fn 開いたライブラリの種類を残し開き直すと新しい種類にする() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");

        push(&file, Path::new("/a"), Kind::Clip).unwrap();
        push(&file, Path::new("/b"), Kind::Image).unwrap();

        assert_eq!(
            load(&file),
            [
                Recent {
                    path: "/b".into(),
                    kind: Some(Kind::Image)
                },
                Recent {
                    path: "/a".into(),
                    kind: Some(Kind::Clip)
                },
            ]
        );
    }

    #[test]
    fn 種類を持たない古い一覧も読み種類は分からないとする() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        fs::write(&file, r#"["/old", {"path": "/new", "kind": "clip"}]"#).unwrap();

        assert_eq!(
            load(&file),
            [
                Recent {
                    path: "/old".into(),
                    kind: None
                },
                Recent {
                    path: "/new".into(),
                    kind: Some(Kind::Clip)
                },
            ]
        );
        push(&file, Path::new("/old"), Kind::Image).unwrap();
        assert_eq!(load(&file)[0].kind, Some(Kind::Image));
    }
}
