use std::collections::HashMap;
use std::path::PathBuf;

use rusqlite::OptionalExtension;
use serde::Serialize;

use crate::category;
use crate::library::{self, err, Library};
use crate::palette;

#[derive(Debug, PartialEq, Serialize)]
pub struct Image {
    pub id: i64,
    pub file_name: String,
    pub hash: String,
    pub width: i64,
    pub height: i64,
    pub color: String,
    pub category_id: Option<i64>,
    pub rating: i64,
    pub imported_at: i64,
    pub memo: String,
    pub tags: Vec<i64>,
    pub hidden: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub parent_id: Option<i64>,
    pub collapsed: bool,
    pub reading: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub reading: String,
}

#[derive(Debug, Serialize)]
pub struct Gallery {
    pub kind: library::Kind,
    pub images: Vec<Image>,
    pub categories: Vec<Category>,
    pub tags: Vec<Tag>,
}

pub fn load(lib: &Library) -> Result<Gallery, String> {
    let conn = &lib.conn;
    let images = images(lib, "deleted_at IS NULL AND missing_at IS NULL ORDER BY id")?;
    let categories = conn
        .prepare(
            "SELECT id, name, parent_id, collapsed, reading FROM categories ORDER BY sort_order, name, id",
        )
        .map_err(err)?
        .query_map([], |r| {
            Ok(Category {
                id: r.get(0)?,
                name: r.get(1)?,
                parent_id: r.get(2)?,
                collapsed: r.get(3)?,
                reading: r.get(4)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    let tags = conn
        .prepare("SELECT id, name, reading FROM tags ORDER BY name, id")
        .map_err(err)?
        .query_map([], |r| {
            Ok(Tag {
                id: r.get(0)?,
                name: r.get(1)?,
                reading: r.get(2)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(Gallery {
        kind: lib.kind()?,
        images,
        categories,
        tags,
    })
}

pub fn trash(lib: &Library) -> Result<Vec<Image>, String> {
    images(lib, "deleted_at IS NOT NULL ORDER BY deleted_at DESC, id")
}

pub fn missing(lib: &Library) -> Result<Vec<Image>, String> {
    images(
        lib,
        "deleted_at IS NULL AND missing_at IS NOT NULL ORDER BY missing_at DESC, id",
    )
}

fn images(lib: &Library, filter: &str) -> Result<Vec<Image>, String> {
    let conn = &lib.conn;
    let mut tags_of: HashMap<i64, Vec<i64>> = HashMap::new();
    let mut stmt = conn
        .prepare("SELECT image_id, tag_id FROM image_tags ORDER BY image_id, tag_id")
        .map_err(err)?;
    let mut rows = stmt.query([]).map_err(err)?;
    while let Some(r) = rows.next().map_err(err)? {
        tags_of
            .entry(r.get(0).map_err(err)?)
            .or_default()
            .push(r.get(1).map_err(err)?);
    }
    let images = conn
        .prepare(&format!(
            "SELECT id, file_name, hash, width, height, color, category_id, rating, imported_at, memo, hidden
             FROM images WHERE {filter}"
        ))
        .map_err(err)?
        .query_map([], |r| {
            Ok(Image {
                id: r.get(0)?,
                file_name: r.get(1)?,
                hash: r.get(2)?,
                width: r.get(3)?,
                height: r.get(4)?,
                color: r.get(5)?,
                category_id: r.get(6)?,
                rating: r.get(7)?,
                imported_at: r.get(8)?,
                memo: r.get(9)?,
                tags: tags_of.remove(&r.get(0)?).unwrap_or_default(),
                hidden: r.get(10)?,
            })
        })
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(images)
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Source {
    pub image_url: Option<String>,
    pub page_url: Option<String>,
    pub link: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Detail {
    pub path: PathBuf,
    pub file_size: i64,
    pub source: Option<Source>,
    pub similar: bool,
    pub palette: Vec<palette::Swatch>,
}

fn palette_of(lib: &Library, hash: &str) -> Vec<palette::Swatch> {
    let path = library::thumb_path(&lib.root, hash);
    match image::open(&path) {
        Ok(img) => palette::extract(&img.to_rgb8()),
        Err(e) => {
            log::warn!(
                "サムネイルを読めないので主要な色を出しません（{}、{e}）",
                path.display()
            );
            Vec::new()
        }
    }
}

pub fn detail(lib: &Library, id: i64) -> Result<Detail, String> {
    let conn = &lib.conn;
    let (file_name, category_id, file_size, hash) = conn
        .query_row(
            "SELECT file_name, category_id, file_size, hash FROM images
             WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .optional()
        .map_err(err)?
        .ok_or(format!("画像が見つかりません（{id}）"))?;
    let source = conn
        .query_row(
            "SELECT image_url, page_url FROM image_sources WHERE image_id = ?1",
            [id],
            |r| {
                let (image_url, page_url): (Option<String>, Option<String>) =
                    (r.get(0)?, r.get(1)?);
                Ok(Source {
                    link: crate::source::link(image_url.as_deref(), page_url.as_deref()),
                    image_url,
                    page_url,
                })
            },
        )
        .optional()
        .map_err(err)?;
    Ok(Detail {
        path: lib
            .root
            .join(category::dir(lib, category_id)?)
            .join(file_name),
        file_size,
        source,
        similar: false,
        palette: palette_of(lib, &hash),
    })
}

fn update(lib: &Library, id: i64, column: &str, value: &dyn rusqlite::ToSql) -> Result<(), String> {
    let changed = lib
        .conn
        .execute(
            &format!("UPDATE images SET {column} = ?1 WHERE id = ?2 AND deleted_at IS NULL"),
            rusqlite::params![value, id],
        )
        .map_err(err)?;
    match changed {
        0 => Err(format!("画像が見つかりません（{id}）")),
        _ => Ok(()),
    }
}

pub fn set_memo(lib: &Library, id: i64, memo: &str) -> Result<(), String> {
    update(lib, id, "memo", &memo)
}

pub fn set_rating(lib: &Library, id: i64, rating: i64) -> Result<(), String> {
    if !(0..=5).contains(&rating) {
        return Err(format!("評価は0〜5で指定してください（{rating}）"));
    }
    update(lib, id, "rating", &rating)
}

pub fn set_hidden(lib: &Library, ids: &[i64], hidden: bool) -> Result<(), String> {
    let tx = lib.conn.unchecked_transaction().map_err(err)?;
    for &id in ids {
        update(lib, id, "hidden", &hidden)?;
    }
    tx.commit().map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{category, library};

    fn insert_image(lib: &Library, name: &str, category_id: Option<i64>, deleted: bool) -> i64 {
        lib.conn
            .execute(
                "INSERT INTO images(file_name, hash, width, height, file_size, file_mtime, color,
                                    category_id, rating, imported_at, registered_at, deleted_at)
                 VALUES (?1, ?1, 320, 480, 1, 1, '#808080', ?2, 3, 1000, 2000, ?3)",
                rusqlite::params![name, category_id, deleted.then_some(3000)],
            )
            .unwrap();
        lib.conn.last_insert_rowid()
    }

    #[test]
    fn ゴミ箱の画像を除いた画像とカテゴリとタグを返す() {
        let dir = tempfile::tempdir().unwrap();
        let mut lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let pose = category::create(&mut lib, None, "ポーズ").unwrap();
        let sit = category::create(&mut lib, Some(pose), "座り").unwrap();
        let a = insert_image(&lib, "a.jpg", Some(sit), false);
        insert_image(&lib, "b.jpg", None, true);
        let c = insert_image(&lib, "c.jpg", None, false);
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO tags(name) VALUES ('振り返り'), ('座り');
                 INSERT INTO image_tags VALUES ({a}, 2), ({a}, 1);
                 UPDATE images SET memo = '腕の角度' WHERE id = {a};"
            ))
            .unwrap();

        let g = load(&lib).unwrap();

        assert_eq!(
            g.images.iter().map(|i| i.id).collect::<Vec<_>>(),
            [a, c],
            "ゴミ箱の b.jpg は出さない"
        );
        assert_eq!(
            g.images[0],
            Image {
                id: a,
                file_name: "a.jpg".into(),
                hash: "a.jpg".into(),
                width: 320,
                height: 480,
                color: "#808080".into(),
                category_id: Some(sit),
                rating: 3,
                imported_at: 1000,
                memo: "腕の角度".into(),
                tags: vec![1, 2],
                hidden: false,
            }
        );
        assert_eq!(g.images[1].tags, Vec::<i64>::new());
        assert_eq!(
            g.categories,
            [
                Category {
                    id: pose,
                    name: "ポーズ".into(),
                    parent_id: None,
                    collapsed: false,
                    reading: String::new(),
                },
                Category {
                    id: sit,
                    name: "座り".into(),
                    parent_id: Some(pose),
                    collapsed: false,
                    reading: String::new(),
                },
            ]
        );
        assert_eq!(
            g.tags.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            ["座り", "振り返り"]
        );
    }

    #[test]
    fn 詳細は実ファイルのパスとファイルサイズと元urlを返す() {
        let dir = tempfile::tempdir().unwrap();
        let mut lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let pose = category::create(&mut lib, None, "ポーズ").unwrap();
        let sit = category::create(&mut lib, Some(pose), "座り").unwrap();
        let a = insert_image(&lib, "a.jpg", Some(sit), false);
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO image_sources VALUES ({a}, 'https://example.com/a.jpg', 'https://example.com/', 5)"
            ))
            .unwrap();

        let d = detail(&lib, a).unwrap();

        assert_eq!(
            d,
            Detail {
                path: dir.path().join("ポーズ/座り/a.jpg"),
                file_size: 1,
                source: Some(Source {
                    image_url: Some("https://example.com/a.jpg".into()),
                    page_url: Some("https://example.com/".into()),
                    link: Some("https://example.com/".into()),
                }),
                similar: false,
                palette: Vec::new(),
            }
        );
    }

    #[test]
    fn 詳細はサムネイルから主要な色を割合の多い順に返す() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);
        std::fs::create_dir_all(library::thumbs_dir(dir.path())).unwrap();
        image::RgbImage::from_fn(100, 40, |x, _| {
            image::Rgb(if x < 75 {
                [240, 240, 240]
            } else {
                [20, 40, 200]
            })
        })
        .save(library::thumb_path(dir.path(), "a.jpg"))
        .unwrap();

        let palette = detail(&lib, a).unwrap().palette;

        assert_eq!(palette.len(), 2, "{palette:?}");
        assert!((palette[0].share - 0.75).abs() < 0.02, "{palette:?}");
        assert!((palette[1].share - 0.25).abs() < 0.02, "{palette:?}");
    }

    #[test]
    fn サムネイルを読めなければ主要な色は空にして詳細は返す() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);

        assert_eq!(detail(&lib, a).unwrap().palette, Vec::new());
    }

    #[test]
    fn 詳細の開くurlは掲載ページurlが開けない値なら画像urlにしどちらも開けなければ出さない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);
        let b = insert_image(&lib, "b.jpg", None, false);
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO image_sources VALUES ({a}, 'https://example.com/a.jpg', 'file:///etc/hosts', 5);
                 INSERT INTO image_sources VALUES ({b}, 'javascript:alert(1)', NULL, 5)"
            ))
            .unwrap();

        let link = |id| detail(&lib, id).unwrap().source.unwrap().link;
        assert_eq!(link(a).as_deref(), Some("https://example.com/a.jpg"));
        assert_eq!(link(b), None);
    }

    #[test]
    fn 未分類の画像の詳細は未分類のフォルダのパスで元urlはない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);

        let d = detail(&lib, a).unwrap();

        assert_eq!(d.path, dir.path().join("_未分類/a.jpg"));
        assert_eq!(d.source, None);
    }

    #[test]
    fn ないかゴミ箱にある画像の詳細はエラーにする() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let trashed = insert_image(&lib, "b.jpg", None, true);

        for id in [trashed, 999] {
            let e = detail(&lib, id).unwrap_err();
            assert!(e.contains("画像が見つかりません"), "{e}");
        }
    }

    #[test]
    fn メモと評価を保存する() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);
        let b = insert_image(&lib, "b.jpg", None, false);

        set_memo(&lib, a, "腕の角度\n肩の線").unwrap();
        set_rating(&lib, a, 5).unwrap();
        set_rating(&lib, b, 0).unwrap();

        let images = load(&lib).unwrap().images;
        assert_eq!(images[0].memo, "腕の角度\n肩の線");
        let ratings: Vec<i64> = images.iter().map(|i| i.rating).collect();
        assert_eq!(ratings, [5, 0], "b の評価3を0（評価なし）にした");
    }

    #[test]
    fn 評価が0から5の外ならエラーにして変えない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);

        for rating in [-1, 6] {
            let e = set_rating(&lib, a, rating).unwrap_err();
            assert!(e.contains("評価は0〜5"), "{e}");
        }
        assert_eq!(load(&lib).unwrap().images[0].rating, 3);
    }

    #[test]
    fn ないかゴミ箱にある画像のメモと評価はエラーにして変えない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let trashed = insert_image(&lib, "b.jpg", None, true);

        for id in [trashed, 999] {
            assert!(set_memo(&lib, id, "x")
                .unwrap_err()
                .contains("画像が見つかりません"));
            assert!(set_rating(&lib, id, 1)
                .unwrap_err()
                .contains("画像が見つかりません"));
        }
        let (memo, rating): (String, i64) = lib
            .conn
            .query_row(
                "SELECT memo, rating FROM images WHERE id = ?1",
                [trashed],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((memo.as_str(), rating), ("", 3));
    }

    #[test]
    fn 空のライブラリでは空の一覧を返す() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();

        let g = load(&lib).unwrap();

        assert!(g.images.is_empty() && g.categories.is_empty() && g.tags.is_empty());
    }

    #[test]
    fn 隠す印を付け外しし一覧とゴミ箱に印を返す() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);
        let b = insert_image(&lib, "b.jpg", None, false);
        insert_image(&lib, "c.jpg", None, false);

        set_hidden(&lib, &[a, b], true).unwrap();
        set_hidden(&lib, &[b], false).unwrap();

        let hidden: Vec<bool> = load(&lib)
            .unwrap()
            .images
            .iter()
            .map(|i| i.hidden)
            .collect();
        assert_eq!(hidden, [true, false, false], "印は a だけに残る");
        lib.conn
            .execute("UPDATE images SET deleted_at = 1 WHERE id = ?1", [a])
            .unwrap();
        assert!(trash(&lib).unwrap()[0].hidden, "ゴミ箱でも印を返す");
    }

    #[test]
    fn 見つからない画像を含むと隠す印をどれにも付けない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = library::create(dir.path(), crate::library::Kind::Image).unwrap();
        let a = insert_image(&lib, "a.jpg", None, false);

        let e = set_hidden(&lib, &[a, 999], true).unwrap_err();

        assert!(e.contains("画像が見つかりません"), "{e}");
        assert!(!load(&lib).unwrap().images[0].hidden);
    }
}
