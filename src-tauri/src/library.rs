use std::ffi::CString;
use std::fmt::Display;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use rusqlite::{Connection, Transaction};

use crate::features;
use crate::fileops::{self, PendingOp};

pub const KURA_DIR: &str = ".kura";

pub const NOT_OPEN: &str = "ライブラリを開いていません";

pub const DRIVE_UNREADABLE: &str =
    "ライブラリのドライブを読めません。ドライブをつなぎ直してから、もう一度試してください";

pub fn thumbs_dir(root: &Path) -> PathBuf {
    root.join(KURA_DIR).join("thumbs")
}

pub fn thumb_path(root: &Path, hash: &str) -> PathBuf {
    thumbs_dir(root).join(format!("{hash}.jpg"))
}

#[expect(clippy::disallowed_methods, reason = "サムネイルを消す")]
pub fn remove_thumb(root: &Path, hash: &str) {
    let thumb = thumb_path(root, hash);
    if let Err(e) = fs::remove_file(&thumb) {
        log::warn!("サムネイルを消せません（{}、{e}）", thumb.display());
    }
}
pub const UNCATEGORIZED_DIR: &str = "_未分類";
pub const BACKUP_DIR: &str = ".kura/backups";
pub const TRASH_DIR: &str = ".kura/trash";
pub const DUPLICATES_DIR: &str = ".kura/trash/.duplicates";
pub const UNSUPPORTED_DIR: &str = "_未対応ファイル";

pub(crate) const MIGRATIONS: &[&str] = &[
    "CREATE TABLE pending_ops(
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        target_id INTEGER,
        copy INTEGER NOT NULL,
        src TEXT NOT NULL,
        dst TEXT NOT NULL
    )",
    "CREATE TABLE categories(
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id INTEGER REFERENCES categories(id),
        sort_order INTEGER NOT NULL DEFAULT 0
    )",
    "CREATE TABLE images(
        id INTEGER PRIMARY KEY,
        file_name TEXT NOT NULL,
        hash TEXT NOT NULL UNIQUE,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        file_size INTEGER NOT NULL,
        file_mtime INTEGER NOT NULL,
        color TEXT NOT NULL,
        category_id INTEGER REFERENCES categories(id),
        rating INTEGER NOT NULL DEFAULT 0,
        memo TEXT NOT NULL DEFAULT '',
        imported_at INTEGER NOT NULL,
        registered_at INTEGER NOT NULL,
        deleted_at INTEGER,
        missing_at INTEGER
    )",
    "CREATE TABLE tags(
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL
    );
    CREATE TABLE image_tags(
        image_id INTEGER NOT NULL REFERENCES images(id),
        tag_id INTEGER NOT NULL REFERENCES tags(id),
        PRIMARY KEY(image_id, tag_id)
    )",
    "CREATE TABLE image_sources(
        image_id INTEGER PRIMARY KEY REFERENCES images(id),
        image_url TEXT NOT NULL,
        page_url TEXT,
        fetched_at INTEGER NOT NULL
    )",
    "ALTER TABLE images ADD COLUMN category_deleted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE categories ADD COLUMN collapsed INTEGER NOT NULL DEFAULT 0",
    "CREATE TABLE boards(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        viewport_x REAL NOT NULL DEFAULT 0,
        viewport_y REAL NOT NULL DEFAULT 0,
        viewport_scale REAL NOT NULL DEFAULT 1 CHECK(viewport_scale > 0),
        updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0)
    );
    CREATE TABLE board_sources(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        image_id INTEGER UNIQUE REFERENCES images(id) ON DELETE SET NULL,
        file_name TEXT NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL
    );
    INSERT INTO board_sources(image_id, file_name, width, height)
        SELECT id, file_name, width, height FROM images ORDER BY id;
    CREATE TRIGGER board_source_insert AFTER INSERT ON images BEGIN
        INSERT INTO board_sources(image_id, file_name, width, height)
        VALUES (NEW.id, NEW.file_name, NEW.width, NEW.height);
    END;
    CREATE TRIGGER board_source_update AFTER UPDATE OF file_name, width, height ON images BEGIN
        UPDATE board_sources SET file_name = NEW.file_name, width = NEW.width, height = NEW.height
        WHERE image_id = OLD.id;
    END;
    CREATE TRIGGER board_source_delete BEFORE DELETE ON images BEGIN
        UPDATE board_sources SET image_id = NULL, file_name = OLD.file_name,
            width = OLD.width, height = OLD.height WHERE image_id = OLD.id;
    END;
    CREATE TABLE board_items(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        source_id INTEGER NOT NULL REFERENCES board_sources(id),
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
        width REAL NOT NULL CHECK(width > 0),
        height REAL NOT NULL CHECK(height > 0),
        x REAL NOT NULL,
        y REAL NOT NULL,
        scale REAL NOT NULL CHECK(scale > 0),
        rotation REAL NOT NULL,
        flipped INTEGER NOT NULL CHECK(flipped IN (0, 1)),
        grayscale INTEGER NOT NULL CHECK(grayscale IN (0, 1)),
        crop_x REAL,
        crop_y REAL,
        crop_width REAL,
        crop_height REAL,
        stack_order INTEGER NOT NULL,
        CHECK((crop_x IS NULL AND crop_y IS NULL AND crop_width IS NULL AND crop_height IS NULL)
           OR (crop_x IS NOT NULL AND crop_y IS NOT NULL AND crop_width IS NOT NULL AND crop_height IS NOT NULL
               AND crop_x >= 0 AND crop_y >= 0 AND crop_width > 0 AND crop_height > 0
               AND crop_x + crop_width <= 1 AND crop_y + crop_height <= 1))
    );
    CREATE INDEX board_items_board ON board_items(board_id, active, stack_order, id);
    CREATE TABLE board_state(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        last_board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL
    );
    INSERT INTO board_state(id) VALUES (1)",
    // SQLite は列の NOT NULL を外せないので、表を作り直す
    "CREATE TABLE image_sources_new(
        image_id INTEGER PRIMARY KEY REFERENCES images(id),
        image_url TEXT,
        page_url TEXT,
        fetched_at INTEGER NOT NULL,
        CHECK(image_url IS NOT NULL OR page_url IS NOT NULL)
    );
    INSERT INTO image_sources_new SELECT image_id, image_url, page_url, fetched_at FROM image_sources;
    DROP TABLE image_sources;
    ALTER TABLE image_sources_new RENAME TO image_sources",
    "ALTER TABLE board_state ADD COLUMN last_added_board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL",
    "ALTER TABLE tags ADD COLUMN reading TEXT NOT NULL DEFAULT '';
    ALTER TABLE categories ADD COLUMN reading TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE images ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
    "CREATE TABLE smart_folders(
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        filter TEXT NOT NULL CHECK(json_valid(filter))
    )",
    "CREATE TABLE library(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        kind TEXT NOT NULL CHECK(kind IN ('image', 'clip'))
    );
    INSERT INTO library(id, kind) VALUES (1, 'image')",
    "CREATE TABLE library_new(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        kind TEXT NOT NULL CHECK(kind IN ('image', 'clip', 'video'))
    );
    INSERT INTO library_new(id, kind) SELECT id, kind FROM library;
    DROP TABLE library;
    ALTER TABLE library_new RENAME TO library",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Clip,
    Video,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Image => "image",
            Kind::Clip => "clip",
            Kind::Video => "video",
        }
    }
}

pub struct Library {
    pub root: PathBuf,
    pub conn: Connection,
    pub(crate) board_session: crate::board::Session,
    /// 接続がディスクの I/O エラーで使えなくなったか。外付けドライブが外れると、つなぎ直しても
    /// 開いていた接続は戻らないので、次に使う前に開き直す
    broken: bool,
    features: Option<features::Store>,
    features_suspect: bool,
}

impl Library {
    pub fn features(&mut self) -> Result<&mut features::Store, String> {
        if self.features.is_none() {
            self.features = Some(features::Store::open(&self.root, self.features_suspect)?);
            self.features_suspect = false;
        }
        Ok(self.features.as_mut().expect("直前に開いた"))
    }

    pub fn kind(&self) -> Result<Kind, String> {
        let kind: String = self
            .conn
            .query_row("SELECT kind FROM library", [], |r| r.get(0))
            .map_err(err)?;
        match kind.as_str() {
            "clip" => Ok(Kind::Clip),
            "image" => Ok(Kind::Image),
            "video" => Ok(Kind::Video),
            other => Err(format!("ライブラリの種類が分かりません（{other}）")),
        }
    }

    /// 使っている途中のエラーではファイルを消さない。外付けドライブが外れたときも DB が壊れたように見えるため
    pub fn with_features<T>(
        &mut self,
        f: impl FnOnce(&mut features::Store) -> Result<T, String>,
    ) -> Result<T, String> {
        let result = f(self.features()?);
        if result.is_err() {
            self.features = None;
            self.features_suspect = true;
        }
        result
    }

    pub fn forget_features(&mut self, hash: &str) {
        if !features::path(&self.root).exists() {
            return;
        }
        if let Err(e) = self.with_features(|s| s.remove(hash)) {
            log::warn!("特徴量を消せません（{hash}、{e}）");
        }
    }
}

pub(crate) fn err(e: impl Display) -> String {
    e.to_string()
}

pub fn create(root: &Path, kind: Kind) -> Result<Library, String> {
    create_with(root, MIGRATIONS, kind)
}

#[expect(clippy::disallowed_methods, reason = "作りかけの .kura/ を消す")]
fn create_with(root: &Path, migrations: &[&str], kind: Kind) -> Result<Library, String> {
    let entries = fs::read_dir(root)
        .map_err(|e| format!("フォルダを読めません（{}、{e}）", root.display()))?;
    let kura = root.join(KURA_DIR);
    let uncategorized = root.join(UNCATEGORIZED_DIR);
    if kind != Kind::Clip {
        for entry in entries {
            if entry.map_err(err)?.file_name() != ".DS_Store" {
                return Err("空のフォルダを選んでください".into());
            }
        }
    } else if kura.exists() {
        return Err(
            "このフォルダはもうライブラリです。「ライブラリを開く」から開いてください".into(),
        );
    }
    let had_uncategorized = uncategorized.is_dir();
    let result = (|| {
        fs::create_dir(&kura).map_err(err)?;
        if !had_uncategorized {
            fs::create_dir(&uncategorized).map_err(err)?;
        }
        let lib = connect(root, migrations)?;
        if kind != Kind::Image {
            lib.conn
                .execute("UPDATE library SET kind = ?1", [kind.as_str()])
                .map_err(err)?;
        }
        Ok(lib)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&kura);
        if !had_uncategorized {
            let _ = fs::remove_dir(&uncategorized);
        }
    }
    result
}

pub fn open(root: &Path) -> Result<Library, String> {
    if !root.is_dir() {
        return Err(format!("ライブラリが見つかりません（{}）", root.display()));
    }
    if !root.join(KURA_DIR).is_dir() {
        return Err(format!(
            "このフォルダはライブラリではありません（{} に {KURA_DIR} がありません）",
            root.display()
        ));
    }
    connect(root, MIGRATIONS)
}

fn connect(root: &Path, migrations: &[&str]) -> Result<Library, String> {
    let mut conn = Connection::open(root.join(KURA_DIR).join("kura.db")).map_err(err)?;
    // 排他モードは WAL を使い始める前に設定したときだけ、共有メモリ（-shm の mmap）の代わりにヒープを使う。
    // mmap だと外付けドライブが外れたときに読み取りでプロセスが落ちる（SIGBUS）ため。
    // WAL：取り込み中も一覧を読めるようにするため。FULL：電源断でも直前のコミットを失わないため
    conn.execute_batch(
        "PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;",
    )
    .map_err(|e| match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked) => {
            "このライブラリは、ほかの Kura が開いています。そちらを閉じてから開き直してください"
                .into()
        }
        _ => err(e),
    })?;
    migrate(&mut conn, migrations, &root.join(BACKUP_DIR))?;
    let mut lib = Library {
        root: root.to_path_buf(),
        conn,
        board_session: crate::board::Session::new(),
        broken: false,
        features: None,
        features_suspect: false,
    };
    for op in fileops::recover(&mut lib, &apply_op)? {
        // shortcut: ログに残すだけで画面には出さない。不整合を画面に出す差分検出（FR-104）で利用者に知らせる
        log::warn!("途中で止まった操作を後始末できません：{op:?}");
    }
    Ok(lib)
}

// 操作の種類ごとの DB の更新。ファイルを動かす操作を作るタスクで種類を足す
fn apply_op(tx: &Transaction, op: &PendingOp) -> Result<(), String> {
    match op.kind.as_str() {
        // 登録に要る情報（ハッシュ、幅と高さなど）は予定に残していない。ファイルは置いたままにし、
        // 差分検出（FR-104）が新しいファイルとして取り込みと同じ扱いで登録する
        "import" => Ok(()),
        crate::category::MOVE_IMAGE => crate::category::apply_move(tx, op),
        crate::category::MOVE_CATEGORY => crate::category::apply_category(tx, op),
        crate::category::TRASH_CATEGORY => crate::category::apply_trash_category(tx, op),
        crate::trash::TRASH_IMAGE => crate::trash::apply_trash(tx, op),
        crate::trash::RESTORE_IMAGE => crate::trash::apply_restore(tx, op),
        crate::skipped::SET_ASIDE | crate::skipped::TRASH_DUPLICATE | crate::workfolder::GATHER => {
            crate::skipped::apply_none(tx, op)
        }
        _ => Err(format!("未知の操作の種類です（{}）", op.kind)),
    }
}

fn migrate(conn: &mut Connection, migrations: &[&str], backups: &Path) -> Result<(), String> {
    let current: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(err)?;
    let current = current as usize;
    if current > migrations.len() {
        return Err(
            "このライブラリはアプリより新しい版で作られています。アプリを更新してください".into(),
        );
    }
    if current > 0 && current < migrations.len() {
        let stamp = stamp(conn)?;
        fs::create_dir_all(backups)
            .map_err(err)
            .and_then(|()| write_copy(conn, &backups.join(format!("kura-v{current}-{stamp}.db"))))
            .map_err(|e| format!("移行前の写しを書けないので、ライブラリを開きません（{e}）"))?;
    }
    for (i, sql) in migrations.iter().enumerate().skip(current) {
        // user_version もトランザクションに含まれるので、失敗した版は丸ごと取り消される
        let tx = conn.transaction().map_err(err)?;
        tx.execute_batch(sql).map_err(err)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)
            .map_err(err)?;
        tx.commit().map_err(err)?;
    }
    Ok(())
}

pub(crate) fn stamp(conn: &Connection) -> Result<String, String> {
    conn.query_row(
        "SELECT strftime('%Y%m%d-%H%M%S', 'now', 'localtime')",
        [],
        |r| r.get(0),
    )
    .map_err(err)
}

/// DB を dst に書き出す（NFR-07）。SQLite のバックアップ機能を使うので、開いたままでも整った写しになる。
pub fn backup(lib: &Library, dst: &Path) -> Result<(), String> {
    write_copy(&lib.conn, dst).map_err(|e| format!("管理情報をエクスポートできません（{e}）"))
}

#[expect(clippy::disallowed_methods, reason = "書きかけの DB の写しを消す")]
pub(crate) fn write_copy(conn: &Connection, dst: &Path) -> Result<(), String> {
    let mut name = dst
        .file_name()
        .ok_or("保存先のファイル名がありません")?
        .to_owned();
    name.push(".tmp");
    let tmp = dst.with_file_name(name);
    let result = conn
        .backup(
            rusqlite::MAIN_DB,
            &tmp,
            None::<fn(rusqlite::backup::Progress)>,
        )
        .map_err(err)
        .and_then(|()| fs::rename(&tmp, dst).map_err(err));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

pub fn location_warning(path: &Path) -> Option<String> {
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if path
        .to_string_lossy()
        .contains("/Library/Mobile Documents/")
    {
        return Some(
            "iCloud Drive の中のフォルダです。iCloud Drive に置いたライブラリは動作を保証しません"
                .into(),
        );
    }
    let cpath = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stat: libc::statfs = unsafe { std::mem::zeroed() };
    // SAFETY: cpath は NUL 終端の文字列で、stat は書き込み可能な構造体
    if unsafe { libc::statfs(cpath.as_ptr(), &mut stat) } == 0
        && stat.f_flags & libc::MNT_LOCAL as u32 == 0
    {
        return Some("ネットワークドライブの中のフォルダです。ネットワークドライブに置いたライブラリは動作を保証しません".into());
    }
    None
}

pub trait Access {
    fn with<T>(&self, f: impl FnOnce(&mut Library) -> Result<T, String>) -> Result<T, String>;
}

impl Access for Mutex<Option<Library>> {
    fn with<T>(&self, f: impl FnOnce(&mut Library) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.lock().unwrap_or_else(PoisonError::into_inner);
        let lib = guard.as_mut().ok_or(NOT_OPEN)?;
        if lib.broken {
            reconnect(lib)?;
        }
        f(lib).map_err(|e| {
            if !io_failure(&e) {
                return e;
            }
            lib.broken = true;
            // SQLite の「database disk image is malformed」などは DB が壊れたように読めるので、画面には出さない
            log::warn!("ライブラリの DB を読み書きできません：{e}");
            DRIVE_UNREADABLE.into()
        })
    }
}

/// 接続が使えなくなったことを示す SQLite のエラー。エラーはここへ文字列で届くので、SQLite の決まった文言で見分ける。
/// 排他モードの接続はページを使い回すので、失敗の後に読み直して確かめる方法では見分けられない
fn io_failure(message: &str) -> bool {
    [
        "disk I/O error",
        "database disk image is malformed",
        "unable to open database file",
        "file is not a database",
    ]
    .iter()
    .any(|m| message.contains(m))
}

fn reconnect(lib: &mut Library) -> Result<(), String> {
    lib.features = None;
    lib.features_suspect = true;
    // 排他ロックを外すため、開く前に古い接続を閉じる。開けなければ壊れたままにし、次の操作で開き直す
    lib.conn = Connection::open_in_memory().map_err(err)?;
    lib.conn = open(&lib.root)?.conn;
    lib.broken = false;
    log::info!("ライブラリの DB を開き直しました：{}", lib.root.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 開いていないライブラリは使えずエラーにする() {
        let m: Mutex<Option<Library>> = Mutex::new(None);
        assert_eq!(
            m.with(|_| Ok(())),
            Err("ライブラリを開いていません".to_string())
        );
    }

    #[test]
    fn ライブラリを使う途中でpanicしても次からは使える() {
        let dir = tempfile::tempdir().unwrap();
        let m = Mutex::new(Some(create(dir.path(), Kind::Image).unwrap()));
        let r = std::panic::catch_unwind(|| {
            m.with(|_| -> Result<(), String> { panic!("途中で止まる") })
        });
        assert!(r.is_err());

        assert_eq!(
            m.with(|lib| Ok(lib.root.clone())),
            Ok(dir.path().to_path_buf())
        );
    }

    fn user_version(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap()
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn out_dir() -> tempfile::TempDir {
        match std::env::var_os("KURA_TEST_DIR") {
            Some(base) => tempfile::tempdir_in(base).unwrap(),
            None => tempfile::tempdir().unwrap(),
        }
    }

    #[test]
    fn 書き出したdbに置き換えると同じライブラリを開ける() {
        let (d, mut lib) = crate::category::tests::setup();
        let pose = crate::category::create(&mut lib, None, "ポーズ").unwrap();
        crate::category::set_collapsed(&lib, &[pose], true).unwrap();
        let out = out_dir();
        let file = out.path().join("kura-backup.db");

        backup(&lib, &file).unwrap();
        crate::category::create(&mut lib, None, "服飾").unwrap();
        drop(lib);
        for name in ["kura.db", "kura.db-wal", "kura.db-shm"] {
            let _ = fs::remove_file(d.path().join(KURA_DIR).join(name));
        }
        fs::copy(&file, d.path().join(KURA_DIR).join("kura.db")).unwrap();
        let lib = open(d.path()).unwrap();

        let g = crate::gallery::load(&lib).unwrap();
        assert_eq!(
            g.categories
                .iter()
                .map(|c| (c.name.as_str(), c.collapsed))
                .collect::<Vec<_>>(),
            [("ポーズ", true)]
        );
        assert_eq!(entries(out.path()), ["kura-backup.db"]);
    }

    #[test]
    fn 書き出しに失敗したら保存先の前のファイルは元のまま() {
        let (_d, lib) = crate::category::tests::setup();
        let out = out_dir();
        let file = out.path().join("kura-backup.db");
        fs::write(&file, "前のバックアップ").unwrap();
        if !crate::category::tests::lock(out.path()) {
            return;
        }

        let r = backup(&lib, &file);
        crate::category::tests::unlock(out.path());

        assert!(r.is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "前のバックアップ");
        assert_eq!(entries(out.path()), ["kura-backup.db"]);
    }

    #[test]
    fn 移行は末尾に足すだけで既存の版のsqlは変わらない() {
        const PINNED: &[&str] = &[
            "f4e1e481178b0b61b51902a5bd645be317625d1c62cfad454e4073b9e27d2511",
            "350ae3ee2d96b128e5cb4742447bd075d30fe951afa2a2753706a1e2f562b8fe",
            "cb0e03df426f25cccc05b179f4d6ecf2b88c049e31c3cdc98c2feaae72ef9a94",
            "e1ee4cc714688ce5b0c7b3e739cad4342fcdb06bc53ccea4f6efd982f2444c29",
            "ddd8acfecc52e31204487fcee27d1f82e28ef7640fdf810a646ade5c72080fda",
            "4fa3633e959c7a3ef030b2746c7a14a7e4f433d4014fbe110102f2eaaa6d20a1",
            "d3b8db0be494018d232341a9fc417b28b789dee67b8840f04cfa61b358b92a2c",
            "6e532aba493c4dc28b77f86ead64bc2d08313eaaea395412dcec38db9a3fb50f",
            "8944bf4ecea3edb13610e0a43a9f377041c71c5b5005c795d5bd801fed319dec",
            "93c72e13efd8b1ff20fdd09b5731c574e513b789e0dde710ae86b010e33a99de",
            "38cb63edd38c68d2a4b3c94fc7e4dfa5b2130f97f6c855e0c0ab54d63c00595a",
            "b65d439f6963fa931a6435bbab4ebd1c7ceb2009bbb67e57da8a668c80c6257f",
            "9a505eb6c9279f38a2bcb26ede3a8e114e5e6fa823fb89e095416bfd28bdf67b",
        ];
        let hashes: Vec<String> = MIGRATIONS
            .iter()
            .map(|sql| crate::import::sha256(sql.as_bytes()))
            .collect();

        assert!(hashes.len() >= PINNED.len());
        assert_eq!(
            &hashes[..PINNED.len()],
            PINNED,
            "既存の移行を書き換えず、MIGRATIONS の末尾に新しい版を足す"
        );
    }

    #[test]
    fn 空のフォルダにライブラリを作ると管理フォルダとdbと未分類ができる() {
        let dir = tempfile::tempdir().unwrap();
        let lib = create(dir.path(), Kind::Image).unwrap();

        assert_eq!(entries(dir.path()), [KURA_DIR, UNCATEGORIZED_DIR]);
        assert!(dir.path().join(".kura/kura.db").is_file());
        let mode: String = lib
            .conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
        let sync: i64 = lib
            .conn
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sync, 2);
        assert_eq!(user_version(&lib.conn), MIGRATIONS.len() as i64);
    }

    #[test]
    fn 排他モードで開き書き込んでも共有メモリのファイルを作らない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = create(dir.path(), Kind::Image).unwrap();
        lib.conn
            .execute("INSERT INTO tags(name) VALUES ('t')", [])
            .unwrap();

        let mode: String = lib
            .conn
            .query_row("PRAGMA locking_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "exclusive");
        assert!(dir.path().join(".kura/kura.db-wal").is_file());
        assert!(!dir.path().join(".kura/kura.db-shm").exists());
    }

    #[test]
    fn 開いている間は同じライブラリをもう一度開けず閉じれば開ける() {
        let dir = tempfile::tempdir().unwrap();
        let lib = create(dir.path(), Kind::Image).unwrap();

        let e = open(dir.path()).err().unwrap();
        assert!(e.contains("ほかの Kura"), "{e}");

        drop(lib);
        open(dir.path()).unwrap();
    }

    #[test]
    fn ds_storeだけのフォルダにもライブラリを作れる() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(".DS_Store"), b"").unwrap();
        create(dir.path(), Kind::Image).unwrap();
    }

    #[test]
    fn 空でないフォルダにはライブラリを作らず中身も変えない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.jpg"), b"image").unwrap();

        let err = create(dir.path(), Kind::Image).err().unwrap();

        assert!(err.contains("空のフォルダ"), "{err}");
        assert_eq!(entries(dir.path()), ["a.jpg"]);
    }

    #[test]
    fn 作成済みのライブラリには重ねて作らない() {
        let dir = tempfile::tempdir().unwrap();
        create(dir.path(), Kind::Image).unwrap();
        assert!(create(dir.path(), Kind::Image).is_err());
        assert!(create(dir.path(), Kind::Clip).is_err());
    }

    #[test]
    fn clipのライブラリは中身のある作業フォルダに作り中身を変えない() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("作品")).unwrap();
        fs::write(dir.path().join("作品/a.clip"), b"clip").unwrap();
        fs::write(dir.path().join("b.png"), b"png").unwrap();

        create(dir.path(), Kind::Clip).unwrap();

        assert_eq!(
            entries(dir.path()),
            [KURA_DIR, UNCATEGORIZED_DIR, "b.png", "作品"]
        );
        assert_eq!(fs::read(dir.path().join("作品/a.clip")).unwrap(), b"clip");
    }

    #[test]
    fn clipのライブラリは既にある未分類のフォルダを使い作成に失敗しても消さない() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join(UNCATEGORIZED_DIR)).unwrap();
        fs::write(dir.path().join(UNCATEGORIZED_DIR).join("a.clip"), b"clip").unwrap();

        assert!(create_with(dir.path(), &["NOT SQL"], Kind::Clip).is_err());
        assert_eq!(entries(dir.path()), [UNCATEGORIZED_DIR]);

        create(dir.path(), Kind::Clip).unwrap();
        assert_eq!(entries(dir.path()), [KURA_DIR, UNCATEGORIZED_DIR]);
    }

    #[test]
    fn 作成の途中で失敗したらフォルダを元の空の状態に戻す() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(".DS_Store"), b"").unwrap();

        assert!(create_with(dir.path(), &["NOT SQL"], Kind::Image).is_err());

        assert_eq!(entries(dir.path()), [".DS_Store"]);
        create(dir.path(), Kind::Image).unwrap();
    }

    #[test]
    fn 作成したライブラリをもう一度開ける() {
        let dir = tempfile::tempdir().unwrap();
        create(dir.path(), Kind::Image)
            .unwrap()
            .conn
            .execute_batch("CREATE TABLE t(name); INSERT INTO t VALUES ('ポーズ')")
            .unwrap();

        let lib = open(dir.path()).unwrap();

        let name: String = lib
            .conn
            .query_row("SELECT name FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "ポーズ");
        assert_eq!(lib.root, dir.path());
    }

    #[test]
    fn 存在しないフォルダを開くと見つからないと返す() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("外したドライブ/ライブラリ");

        let err = open(&missing).err().unwrap();

        assert!(err.contains("見つかりません"), "{err}");
        assert!(!missing.exists());
    }

    #[test]
    fn 管理フォルダのないフォルダは開かず中身も変えない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.jpg"), b"image").unwrap();

        let err = open(dir.path()).err().unwrap();

        assert!(err.contains("ライブラリではありません"), "{err}");
        assert_eq!(entries(dir.path()), ["a.jpg"]);
    }

    #[test]
    fn 元urlは掲載ページurlだけでも保存できどちらもない行は保存できない() {
        let dir = tempfile::tempdir().unwrap();
        let lib = create(dir.path(), Kind::Image).unwrap();
        let image = crate::category::tests::put(&lib, None, "a.png", "a");
        let insert = |image_url: Option<&str>, page_url: Option<&str>| {
            lib.conn.execute(
                "INSERT INTO image_sources(image_id, image_url, page_url, fetched_at) VALUES (?1, ?2, ?3, 1)",
                rusqlite::params![image, image_url, page_url],
            )
        };
        assert!(insert(None, None).is_err());
        insert(None, Some("https://example.test/")).unwrap();
    }

    #[test]
    fn フェーズ1のdbを移行しても画像とカテゴリとタグと元urlを残す() {
        let dir = tempfile::tempdir().unwrap();
        let mut lib = create_with(dir.path(), &MIGRATIONS[..7], Kind::Image).unwrap();
        let category = crate::category::create(&mut lib, None, "服飾").unwrap();
        crate::category::set_collapsed(&lib, &[category], true).unwrap();
        let image = crate::category::tests::put(&lib, Some(category), "参考.png", "画像の内容");
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO tags(name) VALUES ('資料');
                 INSERT INTO image_tags(image_id, tag_id) VALUES ({image}, last_insert_rowid())"
            ))
            .unwrap();
        lib.conn
            .execute(
                "UPDATE images SET memo = '覚え書き', rating = 4 WHERE id = ?1",
                [image],
            )
            .unwrap();
        lib.conn.execute("INSERT INTO image_sources(image_id, image_url, page_url, fetched_at) VALUES (?1, 'https://example.test/image', NULL, 123)", [image]).unwrap();
        assert_eq!(user_version(&lib.conn), 7);
        drop(lib);
        let lib = open(dir.path()).unwrap();
        assert_eq!(user_version(&lib.conn), MIGRATIONS.len() as i64);
        assert_eq!(
            crate::category::tests::row(&lib, image),
            ("参考.png".into(), Some(category))
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("服飾/参考.png")).unwrap(),
            "画像の内容"
        );
        assert_eq!(crate::tag::of(&lib, &[image]).unwrap()[0].name, "資料");
        let metadata: (String, i64, String) = lib.conn.query_row(
            "SELECT memo, rating, image_url FROM images JOIN image_sources ON image_id = images.id WHERE images.id = ?1",
            [image], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).unwrap();
        assert_eq!(
            metadata,
            ("覚え書き".into(), 4, "https://example.test/image".into())
        );
        let s = crate::board::session(&lib);
        assert!(crate::board::list(&lib, s).unwrap().boards.is_empty());
        assert!(crate::board::last(&lib, s).unwrap().is_none());
        let sources = crate::board::sources(&lib, s, &[image]).unwrap();
        assert_eq!(sources[0].file_name, "参考.png");
        drop(lib);
        let lib = open(dir.path()).unwrap();
        assert_eq!(
            crate::board::sources(&lib, crate::board::session(&lib), &[image]).unwrap(),
            sources
        );
    }

    #[test]
    fn 古い版のdbを開くと残りのマイグレーションだけを流す() {
        let mut conn = Connection::open_in_memory().unwrap();
        let backups = out_dir();
        migrate(&mut conn, &["CREATE TABLE a(x)"], backups.path()).unwrap();
        conn.execute("INSERT INTO a VALUES (1)", []).unwrap();

        migrate(
            &mut conn,
            &["CREATE TABLE a(x)", "CREATE TABLE b(y)"],
            backups.path(),
        )
        .unwrap();

        assert_eq!(user_version(&conn), 2);
        let n: i64 = conn
            .query_row("SELECT count(*) FROM a", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn マイグレーションの途中で失敗したら成功した版までで止まる() {
        let mut conn = Connection::open_in_memory().unwrap();

        assert!(migrate(
            &mut conn,
            &["CREATE TABLE a(x)", "CREATE TABLE b(y); NOT SQL"],
            Path::new("/nonexistent")
        )
        .is_err());

        assert_eq!(user_version(&conn), 1);
        let b: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'b'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b, 0);
    }

    #[test]
    fn clipのライブラリを作って開き直しても種類が残る() {
        let dir = tempfile::tempdir().unwrap();
        drop(create(dir.path(), Kind::Clip).unwrap());

        assert_eq!(open(dir.path()).unwrap().kind().unwrap(), Kind::Clip);
    }

    #[test]
    fn 動画のライブラリは空のフォルダにだけ作り開き直しても種類が残る() {
        let full = tempfile::tempdir().unwrap();
        fs::write(full.path().join("a.mp4"), b"mp4").unwrap();
        assert_eq!(
            create(full.path(), Kind::Video).err().unwrap(),
            "空のフォルダを選んでください"
        );

        let dir = tempfile::tempdir().unwrap();
        drop(create(dir.path(), Kind::Video).unwrap());

        assert_eq!(open(dir.path()).unwrap().kind().unwrap(), Kind::Video);
    }

    #[test]
    fn 画像のライブラリを作ると種類は画像になる() {
        let dir = tempfile::tempdir().unwrap();

        assert_eq!(
            create(dir.path(), Kind::Image).unwrap().kind().unwrap(),
            Kind::Image
        );
    }

    #[test]
    fn 種類を持たない古い版のライブラリは画像のライブラリとして開く() {
        let d = out_dir();
        let before_kind = MIGRATIONS
            .iter()
            .position(|sql| sql.starts_with("CREATE TABLE library("))
            .unwrap();
        drop(create_with(d.path(), &MIGRATIONS[..before_kind], Kind::Image).unwrap());

        assert_eq!(open(d.path()).unwrap().kind().unwrap(), Kind::Image);
    }

    #[test]
    fn 動画を足す前の版のclipのライブラリは移行しても種類が残る() {
        let d = out_dir();
        drop(create_with(d.path(), &MIGRATIONS[..MIGRATIONS.len() - 1], Kind::Clip).unwrap());

        assert_eq!(open(d.path()).unwrap().kind().unwrap(), Kind::Clip);
    }

    fn previous_version() -> (tempfile::TempDir, PathBuf) {
        let d = out_dir();
        drop(create_with(d.path(), &MIGRATIONS[..MIGRATIONS.len() - 1], Kind::Image).unwrap());
        let backups = d.path().join(BACKUP_DIR);
        (d, backups)
    }

    #[test]
    fn 古い版のライブラリを開くと移行前の写しを残す() {
        let (d, backups) = previous_version();

        let lib = open(d.path()).unwrap();

        assert_eq!(user_version(&lib.conn), MIGRATIONS.len() as i64);
        let names = entries(&backups);
        assert_eq!(names.len(), 1);
        let prefix = format!("kura-v{}-", MIGRATIONS.len() - 1);
        assert!(
            names[0].starts_with(&prefix) && names[0].ends_with(".db"),
            "{names:?}"
        );
        let copy = Connection::open(backups.join(&names[0])).unwrap();
        assert_eq!(user_version(&copy), MIGRATIONS.len() as i64 - 1);
    }

    #[test]
    fn 最新の版のライブラリを開いても写しを作らない() {
        let (d, backups) = previous_version();
        drop(open(d.path()).unwrap());
        fs::remove_dir_all(&backups).unwrap();

        drop(open(d.path()).unwrap());

        assert!(!backups.exists());
    }

    #[test]
    fn 新しく作ったライブラリには写しを作らない() {
        let d = out_dir();

        drop(create(d.path(), Kind::Image).unwrap());

        assert!(!d.path().join(BACKUP_DIR).exists());
    }

    #[test]
    fn 移行前の写しを書けなければ移行せずにエラーにする() {
        let (d, backups) = previous_version();
        fs::create_dir(&backups).unwrap();
        if !crate::category::tests::lock(&backups) {
            return;
        }

        let result = open(d.path());

        crate::category::tests::unlock(&backups);
        assert!(result.err().unwrap().contains("移行前の写し"));
        let conn = Connection::open(d.path().join(KURA_DIR).join("kura.db")).unwrap();
        assert_eq!(user_version(&conn), MIGRATIONS.len() as i64 - 1);
        assert!(entries(&backups).is_empty());
    }

    #[test]
    fn アプリより新しい版のdbは変更せずにエラーにする() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA user_version = 99").unwrap();

        let err = migrate(&mut conn, &["CREATE TABLE a(x)"], Path::new("/nonexistent"))
            .err()
            .unwrap();

        assert!(err.contains("新しい版"), "{err}");
        assert_eq!(user_version(&conn), 99);
    }

    fn tables(file: &Path) -> Vec<String> {
        let conn = Connection::open(file).unwrap();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap();
        let names = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap();
        names
    }

    #[test]
    fn ライブラリを開いただけや取り込んだだけではfeatures_dbを作らない() {
        let (d, mut lib) = crate::category::tests::setup();
        let src = out_dir();
        let png = src.path().join("a.png");
        image::RgbImage::from_pixel(4, 4, image::Rgb([10, 0, 0]))
            .save_with_format(&png, image::ImageFormat::Png)
            .unwrap();

        crate::import::import(&mut lib, &png, None).unwrap();
        drop(lib);
        drop(open(d.path()).unwrap());

        assert!(!features::path(d.path()).exists());
    }

    #[test]
    fn 特徴量をエラーで閉じた後は中身を確かめて開き直し壊れていれば作り直す() {
        let (d, mut lib) = crate::category::tests::setup();
        let big = lib
            .with_features(|s| Ok(features::tests::fill(s, 40)))
            .unwrap();
        let e = lib.with_features(|_| -> Result<(), String> { Err("途中で失敗".into()) });
        assert!(e.is_err());
        features::tests::corrupt(&features::path(d.path()));

        let rows = lib.with_features(|s| s.load(&big)).unwrap();

        assert!(rows.is_empty());
    }

    #[test]
    fn エラーで閉じていなければ特徴量を開き直しても中身を確かめない() {
        let (d, mut lib) = crate::category::tests::setup();
        lib.with_features(|s| Ok(features::tests::fill(s, 40)))
            .unwrap();
        lib.features = None;
        let broken = features::tests::corrupt(&features::path(d.path()));

        lib.with_features(|_| Ok(())).unwrap();

        assert_eq!(fs::read(features::path(d.path())).unwrap(), broken);
    }

    #[test]
    fn 書き出したdbに特徴量は入らず大きさも版も変わらない() {
        let (_d, mut lib) = crate::category::tests::setup();
        crate::category::tests::put(&lib, None, "a.jpg", "A");
        let out = out_dir();
        let before = out.path().join("before.db");
        backup(&lib, &before).unwrap();

        lib.with_features(|s| Ok(features::tests::fill(s, 40)))
            .unwrap();
        let after = out.path().join("after.db");
        backup(&lib, &after).unwrap();

        assert!(!tables(&after).contains(&"embeddings".to_string()));
        assert_eq!(
            fs::metadata(&after).unwrap().len(),
            fs::metadata(&before).unwrap().len()
        );
        assert_eq!(user_version(&lib.conn), MIGRATIONS.len() as i64);
    }

    #[test]
    fn 古いkura_dbに戻しても掃除で写しにない画像の特徴量だけが消える() {
        let (d, mut lib) = crate::category::tests::setup();
        crate::category::tests::put(&lib, None, "a.jpg", "A");
        let out = out_dir();
        let copy = out.path().join("old.db");
        backup(&lib, &copy).unwrap();
        crate::category::tests::put(&lib, None, "b.jpg", "B");
        features::tests::seed(&mut lib, &["A", "B"]);
        drop(lib);
        for name in ["kura.db", "kura.db-wal", "kura.db-shm"] {
            let _ = fs::remove_file(d.path().join(KURA_DIR).join(name));
        }
        fs::copy(&copy, d.path().join(KURA_DIR).join("kura.db")).unwrap();
        let mut lib = open(d.path()).unwrap();
        let keep: std::collections::HashSet<String> = {
            let mut stmt = lib.conn.prepare("SELECT hash FROM images").unwrap();
            let hashes = stmt
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            hashes
        };
        let aspects = [features::tests::aspect("content", "m1", 4)];

        let n = lib.with_features(|s| s.sweep(&keep, &aspects)).unwrap();

        assert_eq!(n, 1);
        assert_eq!(features::tests::stored(&mut lib), ["A".to_string()].into());
    }

    #[test]
    fn icloud_driveの下を指定すると警告する() {
        let path = Path::new("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/資料");
        assert!(location_warning(path).unwrap().contains("iCloud Drive"));
    }

    #[test]
    fn 内蔵ディスクのフォルダには警告しない() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(location_warning(dir.path()), None);
    }
}
