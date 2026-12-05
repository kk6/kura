//! CLIP STUDIO PAINT のファイル（.clip）。先頭が `CSFCHUNK` で、`CHNK` と4文字の種類、
//! 8バイトのビッグエンディアンの長さ、中身、というチャンクが続く。`CHNKSQLi` の中身は
//! SQLite のデータベースで、CanvasPreview にプレビューの PNG、Canvas にキャンバスの大きさがある。
//! 公開されている解析情報と、利用者の見本で確かめた構造（docs/requirements.md の5.8）

use rusqlite::{Connection, OpenFlags};

use crate::library::err;

const MAGIC: &[u8] = b"CSFCHUNK";
const HEADER: usize = 24;
const CHUNK_HEADER: usize = 16;

pub fn is_clip(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

#[derive(Debug)]
pub struct Clip {
    pub width: u32,
    pub height: u32,
    pub preview: Vec<u8>,
}

fn database(bytes: &[u8]) -> Option<&[u8]> {
    let mut at = HEADER;
    while at + CHUNK_HEADER <= bytes.len() {
        let head = &bytes[at..at + CHUNK_HEADER];
        if &head[..4] != b"CHNK" {
            return None;
        }
        let len = usize::try_from(u64::from_be_bytes(head[8..16].try_into().ok()?)).ok()?;
        let body = at + CHUNK_HEADER;
        let end = body.checked_add(len).filter(|&e| e <= bytes.len())?;
        if &head[4..8] == b"SQLi" {
            return Some(&bytes[body..end]);
        }
        at = end;
    }
    None
}

pub fn read(bytes: &[u8]) -> Result<Clip, String> {
    let db = database(bytes).ok_or(".clip の中にプレビューのデータベースがありません")?;
    let mut conn =
        Connection::open_with_flags(":memory:", OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(err)?;
    conn.deserialize_read_exact(rusqlite::MAIN_DB, db, db.len(), true)
        .map_err(|e| format!(".clip のプレビューのデータベースを読めません（{e}）"))?;
    let (width, height): (f64, f64) = conn
        .query_row(
            "SELECT CanvasWidth, CanvasHeight FROM Canvas ORDER BY _PW_ID LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!(".clip のキャンバスの大きさを読めません（{e}）"))?;
    let preview: Vec<u8> = conn
        .query_row(
            "SELECT ImageData FROM CanvasPreview ORDER BY _PW_ID LIMIT 1",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!(".clip のプレビューを読めません（{e}）"))?;
    Ok(Clip {
        width: width.round() as u32,
        height: height.round() as u32,
        preview,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use rusqlite::Connection;
    use std::io::Cursor;

    pub(crate) fn png(w: u32, h: u32, color: [u8; 3]) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        RgbImage::from_pixel(w, h, Rgb(color))
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    fn chunk(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = b"CHNK".to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(&(body.len() as u64).to_be_bytes());
        out.extend_from_slice(body);
        out
    }

    pub(crate) fn file(canvas: (f64, f64), preview: &[u8]) -> Vec<u8> {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE Canvas(_PW_ID INTEGER PRIMARY KEY, MainId INTEGER,
                                 CanvasWidth REAL, CanvasHeight REAL, CanvasResolution REAL);
             CREATE TABLE CanvasPreview(_PW_ID INTEGER PRIMARY KEY, MainId INTEGER, CanvasId INTEGER,
                                        ImageType INTEGER, ImageWidth INTEGER, ImageHeight INTEGER,
                                        ImageData BLOB);",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO Canvas VALUES (1, 1, ?1, ?2, 350.0)",
            rusqlite::params![canvas.0, canvas.1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO CanvasPreview VALUES (1, 1, 1, 1, 0, 0, ?1)",
            [preview],
        )
        .unwrap();
        let db = conn.serialize(rusqlite::MAIN_DB).unwrap().to_vec();

        let chunks = [
            chunk(b"Head", &[0; 40]),
            chunk(b"Exta", &[7; 100]),
            chunk(b"SQLi", &db),
            chunk(b"Foot", &[]),
        ]
        .concat();
        let mut out = b"CSFCHUNK".to_vec();
        out.extend_from_slice(&((24 + chunks.len()) as u64).to_be_bytes());
        out.extend_from_slice(&24u64.to_be_bytes());
        out.extend_from_slice(&chunks);
        out
    }

    #[test]
    fn 先頭がcsfchunkのファイルだけをclipとみなす() {
        assert!(is_clip(&file((100.0, 200.0), &png(10, 20, [1, 2, 3]))));
        assert!(!is_clip(b"CSFCHUN"));
        assert!(!is_clip(&png(10, 20, [1, 2, 3])));
    }

    #[test]
    fn 埋め込みのsqliteからキャンバスの大きさとプレビューを読む() {
        let preview = png(72, 102, [200, 30, 40]);

        let clip = read(&file((2894.0, 4093.0), &preview)).unwrap();

        assert_eq!((clip.width, clip.height), (2894, 4093));
        assert_eq!(clip.preview, preview);
    }

    #[test]
    fn sqliteのチャンクがなければエラーにする() {
        let mut bytes = file((100.0, 100.0), &png(1, 1, [0, 0, 0]));
        let at = bytes.windows(8).position(|w| w == b"CHNKSQLi").unwrap();
        bytes[at + 4..at + 8].copy_from_slice(b"Xxxx");

        assert!(read(&bytes).unwrap_err().contains("プレビュー"));
    }

    #[test]
    fn チャンクの長さがファイルを越えるならエラーにする() {
        let bytes = file((100.0, 100.0), &png(1, 1, [0, 0, 0]));

        assert!(read(&bytes[..bytes.len() - 40]).is_err());
    }
}
