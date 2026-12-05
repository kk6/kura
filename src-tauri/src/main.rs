mod backfill;
pub mod board;
mod calc;
mod category;
mod clip;
mod clipboard;
mod features;
mod fileops;
mod gallery;
mod import;
mod library;
mod manifest;
mod menu;
mod merge;
mod model;
mod origin;
mod palette;
mod recent;
mod restore;
mod settings;
mod settle;
mod similar;
mod skipped;
mod smart_folder;
mod source;
mod sync;
mod tag;
mod terminate;
mod trash;
mod video;
mod windows;
mod worker;
mod workfolder;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use library::{Access, Library};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WindowEvent};

const BOARD: &str = "board";

#[derive(Default)]
struct Current(Arc<Mutex<Option<Library>>>);

struct Models(Result<manifest::Manifest, String>);

impl Models {
    fn manifest(&self) -> Result<&manifest::Manifest, String> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

fn app_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = if cfg!(debug_assertions) {
        dir.join("debug")
    } else {
        dir
    };
    Ok(dir.join(name))
}

fn manifest_file(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return Ok(concat!(env!("CARGO_MANIFEST_DIR"), "/../ml/model.json").into());
    }
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("worker/model.json"))
}

fn worker_spec(app: &AppHandle) -> Result<worker::Spec, String> {
    let mut args: Vec<std::ffi::OsString> = Vec::new();
    let program = if cfg!(debug_assertions) {
        let python = PathBuf::from(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../ml/.venv/bin/python"
        ));
        if !python.exists() {
            return Err(format!(
                "ワーカーの Python がありません（{}）。ml/ で uv sync を実行してください",
                python.display()
            ));
        }
        args.extend(["-m".into(), "kura_worker".into()]);
        python
    } else {
        let dir = app.path().resource_dir().map_err(|e| e.to_string())?;
        dir.join("worker/kura-worker")
    };
    args.extend([
        "--manifest".into(),
        manifest_file(app)?.into(),
        "--model-dir".into(),
        app_file(app, "models")?.into(),
    ]);
    Ok(worker::Spec { program, args })
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    app_file(app, "settings.json")
}

fn recent_file(app: &AppHandle) -> Result<PathBuf, String> {
    app_file(app, "recent-libraries.json")
}

fn allow_assets<R: Runtime>(app: &AppHandle<R>, root: &std::path::Path) -> tauri::Result<()> {
    let scope = app.asset_protocol_scope();
    let kura = root.join(library::KURA_DIR);
    // ルートの ** は . で始まる .kura に入らないので、サムネイルは別に許可する。
    // DB とゴミ箱はそれに頼らず明示的に禁じる（forbid は allow より優先される）
    scope.allow_directory(root, true)?;
    scope.allow_directory(library::thumbs_dir(root), true)?;
    for name in [
        "kura.db",
        "kura.db-wal",
        "kura.db-shm",
        "features.db",
        "features.db-wal",
        "features.db-shm",
    ] {
        scope.forbid_file(kura.join(name))?;
    }
    scope.forbid_directory(kura.join("trash"), true)
}

fn activate(
    app: &AppHandle,
    current: &Current,
    result: Result<Library, String>,
) -> Result<PathBuf, String> {
    let lib = result.inspect_err(|e| log::warn!("{e}"))?;
    let root = lib.root.clone();
    let kind = lib.kind()?;
    let images = kind == library::Kind::Image;
    allow_assets(app, &root).map_err(|e| e.to_string())?;
    if let Err(e) = recent::push(&recent_file(app)?, &root, kind) {
        log::error!("最近使ったライブラリを保存できません：{e}");
    }
    *current.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(lib);
    windows::close_board(app);
    let s = load_settings(app.clone());
    if let Err(e) = menu::build(
        app,
        s.board_enabled && images,
        s.similarity_enabled && images,
        images,
        s.hide_mode,
    )
    .and_then(|m| app.set_menu(m))
    {
        log::warn!("ライブラリの種類に合わせてメニューを変えられません：{e}");
    }
    log::info!("ライブラリを開きました：{}", root.display());
    app.state::<calc::Calc>().wake();
    app.state::<origin::Search>().cancel();
    Ok(root)
}

#[tauri::command]
fn list_recent_libraries(app: AppHandle) -> Vec<recent::Recent> {
    recent_file(&app)
        .inspect_err(|e| log::error!("最近使ったライブラリを読めません：{e}"))
        .map(|file| recent::load(&file))
        .unwrap_or_default()
}

#[tauri::command]
async fn missing_recent_libraries(app: AppHandle) -> Vec<PathBuf> {
    recent::missing(&list_recent_libraries(app))
}

#[tauri::command]
fn forget_recent_library(app: AppHandle, path: PathBuf) -> Result<Vec<recent::Recent>, String> {
    recent::remove(&recent_file(&app)?, &path)
        .map_err(|e| format!("最近使ったライブラリの一覧を保存できません（{e}）"))
}

#[tauri::command]
fn load_settings(app: AppHandle) -> settings::Settings {
    settings_file(&app)
        .inspect_err(|e| log::error!("設定を読めません：{e}"))
        .map(|file| settings::load(&file))
        .unwrap_or_default()
}

#[tauri::command]
async fn save_settings(app: AppHandle, settings: settings::Settings) -> Result<(), String> {
    let _held = if settings.board_enabled {
        None
    } else {
        Some(windows::settle(&app, &[BOARD]).await?)
    };
    let mut similarity = None;
    let images = app
        .state::<Current>()
        .0
        .with(|l| l.kind())
        .map_or(true, |k| k == library::Kind::Image);
    settings::save_and_apply(&settings_file(&app)?, &settings, |before, after| {
        similarity = Some((before.similarity_enabled, after.similarity_enabled));
        if after.board_enabled == before.board_enabled
            && after.similarity_enabled == before.similarity_enabled
        {
            return Ok(());
        }
        menu::build(
            &app,
            after.board_enabled && images,
            after.similarity_enabled && images,
            images,
            after.hide_mode,
        )
        .and_then(|m| app.set_menu(m))
        .map_err(|e| format!("メニューを変えられません（{e}）"))?;
        windows::update_gallery(&app, |_| {});
        if !after.board_enabled {
            windows::close_board(&app);
        }
        Ok(())
    })?;
    match similarity {
        Some((false, true)) => app.state::<calc::Calc>().wake(),
        Some((true, false)) => app.state::<calc::Calc>().halt(),
        _ => {}
    }
    Ok(())
}

fn toggle_hide_mode(app: &AppHandle) {
    let on = match settings_file(app).and_then(|f| {
        settings::update(&f, |s| s.hide_mode = !s.hide_mode)
            .map_err(|e| format!("設定を保存できません（{e}）"))?;
        Ok(settings::load(&f).hide_mode)
    }) {
        Ok(on) => on,
        Err(e) => {
            log::error!("隠すモードを切り替えられません：{e}");
            settings_file(app).is_ok_and(|f| settings::load(&f).hide_mode)
        }
    };
    if let Err(e) = menu::check(app, menu::HIDE_MODE, on) {
        log::warn!("「隠すモード」の印を変えられません：{e}");
    }
    if let Err(e) = app.emit("hide-mode", on) {
        log::warn!("隠すモードを画面に知らせられません：{e}");
    }
}

#[tauri::command]
fn set_hidden(
    app: AppHandle,
    current: State<Current>,
    ids: Vec<i64>,
    hidden: bool,
) -> Result<(), String> {
    current
        .0
        .with(|lib| gallery::set_hidden(lib, &ids, hidden))?;
    notify_board(&app);
    Ok(())
}

#[tauri::command]
fn model_size(models: State<Models>) -> Result<u64, String> {
    Ok(model::size(models.manifest()?))
}

#[tauri::command]
fn missing_models(app: AppHandle, models: State<Models>) -> Result<model::Missing, String> {
    Ok(model::missing(
        models.manifest()?,
        &app_file(&app, "models")?,
    ))
}

#[tauri::command]
async fn prepare_models(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let manifest = app.state::<Models>().manifest()?.clone();
        let dir = app_file(&app, "models")?;
        model::prepare(&dir, &model::files(&manifest), |done, total| {
            let p = ImportProgress {
                done: done as usize,
                total: total as usize,
            };
            if let Err(e) = app.emit_to("main", "model-progress", p) {
                log::warn!("モデルのダウンロードの進み具合を送れません：{e}");
            }
        })?;
        log::info!("モデルをそろえました：{}", dir.display());
        app.state::<calc::Calc>().wake();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn features_status(calc: State<calc::Calc>) -> calc::Status {
    calc.status()
}

#[tauri::command]
fn retry_features(calc: State<calc::Calc>) {
    calc.retry();
}

#[tauri::command]
fn similar_images(
    app: AppHandle,
    current: State<Current>,
    models: State<Models>,
    id: i64,
) -> Result<similar::Similar, String> {
    let manifest = models.manifest()?;
    let missing = model::missing(manifest, &app_file(&app, "models")?).aspects;
    let start = std::time::Instant::now();
    let result = current
        .0
        .with(|lib| similar::similar(lib, &manifest.aspects, id, &missing))?;
    log::info!(
        "類似度を計算しました（{}枚、未計算 {}枚、{:?}）",
        result.ids.len(),
        result.uncomputed,
        start.elapsed()
    );
    Ok(result)
}

#[derive(Serialize)]
struct SimilarToFile {
    #[serde(flatten)]
    similar: similar::Similar,
    thumb: Vec<u8>,
}

#[tauri::command]
async fn similar_to_file(app: AppHandle, path: PathBuf) -> Result<SimilarToFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let aspects = app.state::<Models>().manifest()?.aspects.clone();
        let temp = app.path().temp_dir().map_err(|e| e.to_string())?;
        let start = std::time::Instant::now();
        let (similar, thumb) = similar::search_file(
            &*app.state::<Current>().0,
            &app.state::<calc::Calc>(),
            &aspects,
            &path,
            &temp,
        )
        .inspect_err(|e| {
            log::warn!(
                "ライブラリの外の画像で探せません（{}、{e}）",
                path.display()
            )
        })?;
        log::info!(
            "ライブラリの外の画像で探しました（{}枚、未計算 {}枚、{:?}）",
            similar.ids.len(),
            similar.uncomputed,
            start.elapsed()
        );
        Ok(SimilarToFile { similar, thumb })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn image_pose(
    app: AppHandle,
    current: State<Current>,
    models: State<Models>,
    id: i64,
) -> Result<similar::PoseOf, String> {
    let manifest = models.manifest()?;
    let missing = model::missing(manifest, &app_file(&app, "models")?).aspects;
    current
        .0
        .with(|lib| similar::pose_of(lib, &manifest.aspects, id, &missing))
        .inspect_err(|e| log::warn!("ポーズを読めません（{id}、{e}）"))
}

#[tauri::command]
async fn find_origin_groups(app: AppHandle) -> Result<Option<Vec<Vec<i64>>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let aspects = app.state::<Models>().manifest()?.aspects.clone();
        let start = std::time::Instant::now();
        let groups = origin::find(
            &*app.state::<Current>().0,
            &app.state::<origin::Search>(),
            &aspects,
            &mut |p| {
                if let Err(e) = app.emit_to("main", "origin-progress", p) {
                    log::warn!("元が同じ画像を探す進み具合を送れません：{e}");
                }
            },
        )?;
        match &groups {
            Some(g) => log::info!(
                "元が同じ画像の組を探しました（{}組、{:?}）",
                g.len(),
                start.elapsed()
            ),
            None => log::info!("元が同じ画像の組を探すのを中止しました"),
        }
        Ok(groups)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_origin_groups(search: State<origin::Search>) {
    search.cancel();
}

fn calc_env(app: &AppHandle, manifest: Option<manifest::Manifest>) -> calc::Env {
    let aspects = manifest
        .as_ref()
        .map(|m| m.aspects.clone())
        .unwrap_or_default();
    let (a, b, c, d) = (app.clone(), app.clone(), app.clone(), app.clone());
    let loaded = manifest.is_some();
    calc::Env {
        enabled: Box::new(move || {
            loaded && settings_file(&a).is_ok_and(|f| settings::load(&f).similarity_enabled)
        }),
        aspects,
        available: Box::new(move |aspect| {
            app_file(&d, "models").is_ok_and(|dir| model::available(&dir, aspect))
        }),
        start: Box::new(move |usable| {
            let spec = worker_spec(&b)?;
            let timeouts = worker::Timeouts {
                ready: std::time::Duration::from_secs(60),
                reply: std::time::Duration::from_secs(30),
            };
            let w = worker::Worker::start(&spec, usable, timeouts)?;
            Ok(Box::new(w) as Box<dyn calc::Compute>)
        }),
        notify: Box::new(move |s| {
            if let Err(e) = c.emit_to("main", "features-progress", s) {
                log::warn!("特徴量の計算の進み具合を送れません：{e}");
            }
        }),
    }
}

#[derive(Serialize)]
struct Boards {
    session: board::LibrarySession,
    #[serde(flatten)]
    list: board::List,
}

#[tauri::command]
fn list_boards(current: State<Current>) -> Result<Boards, String> {
    current.0.with(|lib| {
        let session = board::session(lib);
        let list = board::list(lib, session)?;
        Ok(Boards { session, list })
    })
}

#[tauri::command]
fn open_board(
    current: State<Current>,
    session: board::LibrarySession,
    id: board::BoardId,
) -> Result<board::EditingBoard, String> {
    current.0.with(|lib| board::open(lib, session, id))
}

#[tauri::command]
fn create_board(
    current: State<Current>,
    session: board::LibrarySession,
    name: String,
) -> Result<board::EditingBoard, String> {
    let empty = board::Snapshot {
        viewport: board::Viewport::default(),
        items: vec![],
    };
    current
        .0
        .with(|lib| board::create(lib, session, &name, &empty))
}

#[tauri::command]
fn rename_board(
    current: State<Current>,
    session: board::LibrarySession,
    id: board::BoardId,
    name: String,
) -> Result<board::Summary, String> {
    current.0.with(|lib| board::rename(lib, session, id, &name))
}

#[tauri::command]
fn save_board(
    current: State<Current>,
    edit: board::Edit,
    revision: u64,
    snapshot: board::Snapshot,
) -> Result<board::EditingBoard, String> {
    current
        .0
        .with(|lib| board::save(lib, edit, revision, &snapshot))
}

#[tauri::command]
fn drop_on_board(
    current: State<Current>,
    edit: board::Edit,
    revision: u64,
    images: Vec<i64>,
    at: board::Point,
) -> Result<board::EditingBoard, String> {
    let dropped = current
        .0
        .with(|lib| board::drop_images(lib, edit, revision, &images, at))?;
    log::info!(
        "ボードにドロップしました：ボード {}、{}枚",
        edit.board_id.0,
        images.len()
    );
    Ok(dropped)
}

/// ウィンドウを新しく作るときはイベントが画面の準備より先に届くので、ここに残して取りに来させる
#[derive(Default)]
struct Reveal(Mutex<Option<board::Added>>);

#[tauri::command]
async fn add_to_board(
    app: AppHandle,
    session: board::LibrarySession,
    target: board::Target,
    images: Vec<i64>,
) -> Result<(), String> {
    let _held = windows::settle(&app, &[BOARD])
        .await
        .map_err(|e| format!("ボードを保存できないため、追加できません（{e}）"))?;
    let added = app
        .state::<Current>()
        .0
        .with(|lib| board::add(lib, session, &target, &images))?;
    log::info!(
        "ボードに追加しました：ボード {}、{}枚",
        added.board_id.0,
        added.placements.len()
    );
    *app.state::<Reveal>()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = Some(added);
    windows::show_board_window(app.clone()).await?;
    if let Err(e) = app.emit_to(BOARD, "board-reveal", ()) {
        log::warn!("ボードに追加を知らせられません：{e}");
    }
    Ok(())
}

#[tauri::command]
fn board_sources(
    current: State<Current>,
    session: board::LibrarySession,
    ids: Vec<board::SourceId>,
) -> Result<Vec<board::Source>, String> {
    current.0.with(|lib| board::refresh(lib, session, &ids))
}

fn notify_board(app: &AppHandle) {
    if let Err(e) = app.emit_to(BOARD, "images-changed", ()) {
        log::warn!("ボードに画像の変更を知らせられません：{e}");
    }
}

#[tauri::command]
fn show_in_gallery(app: AppHandle, id: i64) -> Result<(), String> {
    let w = app
        .get_webview_window("main")
        .ok_or("ギャラリーのウィンドウがありません")?;
    w.unminimize()
        .and_then(|_| w.show())
        .and_then(|_| w.set_focus())
        .and_then(|_| app.emit_to("main", "gallery-reveal", id))
        .map_err(|e| format!("ギャラリーで表示できません（{e}）"))
}

#[tauri::command]
fn take_board_reveal(reveal: State<Reveal>) -> Option<board::Added> {
    reveal
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take()
}

#[tauri::command]
fn delete_board(
    current: State<Current>,
    session: board::LibrarySession,
    id: board::BoardId,
) -> Result<(), String> {
    current.0.with(|lib| board::delete(lib, session, id))
}

#[tauri::command]
fn location_warning(path: PathBuf) -> Option<String> {
    library::location_warning(&path)
}

#[tauri::command]
fn create_library(
    app: AppHandle,
    current: State<Current>,
    calc: State<calc::Calc>,
    path: PathBuf,
    kind: library::Kind,
) -> Result<PathBuf, String> {
    release(&current, &calc);
    let created = library::create(&path, kind).map(|mut lib| {
        for e in workfolder::gather(&mut lib) {
            log::warn!(
                "直下の .clip を {} へ移せません：{e}",
                library::UNCATEGORIZED_DIR
            );
        }
        lib
    });
    activate(&app, &current, created)
}

#[tauri::command]
fn loose_clips(path: PathBuf) -> Result<usize, String> {
    workfolder::loose_clips(&path).map(|names| names.len())
}

#[tauri::command]
fn open_library(
    app: AppHandle,
    current: State<Current>,
    calc: State<calc::Calc>,
    path: PathBuf,
) -> Result<PathBuf, String> {
    release(&current, &calc);
    activate(&app, &current, library::open(&path))
}

fn release(current: &Current, calc: &calc::Calc) {
    calc.halt();
    current
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
}

#[tauri::command]
fn load_gallery(current: State<Current>) -> Result<gallery::Gallery, String> {
    current.0.with(|lib| gallery::load(lib))
}

#[tauri::command]
fn image_detail(
    current: State<Current>,
    models: State<Models>,
    id: i64,
) -> Result<gallery::Detail, String> {
    current.0.with(|lib| {
        let mut detail = gallery::detail(lib, id)?;
        detail.similar = models
            .manifest()
            .and_then(|m| similar::ready(lib, &m.aspects, id))
            .unwrap_or_else(|e| {
                log::warn!("類似検索できるかを確かめられません（{id}、{e}）");
                false
            });
        Ok(detail)
    })
}

#[tauri::command]
fn show_in_finder(current: State<Current>, id: Option<i64>) -> Result<(), String> {
    let args = current.0.with(|lib| match id {
        Some(id) => Ok(vec!["-R".into(), gallery::detail(lib, id)?.path]),
        None => Ok(vec![lib.root.clone()]),
    })?;
    let status = std::process::Command::new("open")
        .args(args)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Finder で開けません（{status}）"))
    }
}

#[tauri::command]
fn open_in_app(current: State<Current>, id: i64) -> Result<(), String> {
    let path = current.0.with(|lib| Ok(gallery::detail(lib, id)?.path))?;
    source::open("open", &path.to_string_lossy())
}

#[tauri::command]
fn open_source_url(current: State<Current>, id: i64) -> Result<(), String> {
    let url = current.0.with(|lib| {
        gallery::detail(lib, id)?
            .source
            .and_then(|s| s.link)
            .ok_or("開けるURLがありません".into())
    })?;
    source::open("open", &url)
}

#[tauri::command]
fn search_google(current: State<Current>, id: i64) -> Result<bool, String> {
    let detail = current.0.with(|lib| gallery::detail(lib, id))?;
    let image_url = detail.source.and_then(|s| s.image_url);
    let url = source::lens_url(image_url.as_deref());
    let copy = image_url.as_deref().and_then(source::valid).is_none();
    if copy {
        clipboard::copy_image(&detail.path)?;
    }
    source::open("open", &url)?;
    Ok(copy)
}

#[tauri::command]
fn open_help_link(url: String) -> Result<(), String> {
    let url = source::valid(&url).ok_or(format!("開けない URL です（{url}）"))?;
    source::open("open", &url)
}

#[tauri::command]
fn set_memo(current: State<Current>, id: i64, memo: String) -> Result<(), String> {
    current.0.with(|lib| gallery::set_memo(lib, id, &memo))
}

#[tauri::command]
fn set_rating(current: State<Current>, id: i64, rating: i64) -> Result<(), String> {
    current.0.with(|lib| gallery::set_rating(lib, id, rating))
}

/// 画像を移すので、取り込みと同じく別のスレッドで行う（同期のコマンドは画面のスレッドを止める）
#[tauri::command]
async fn set_category(
    app: AppHandle,
    ids: Vec<i64>,
    category: Option<i64>,
) -> Result<category::Assigned, String> {
    with_library(app, move |lib| {
        let result = category::assign(lib, &ids, category)?;
        for f in &result.failed {
            log::warn!("画像 {} のカテゴリを変えられません：{}", f.id, f.message);
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
async fn create_category(app: AppHandle, parent: Option<i64>, name: String) -> Result<i64, String> {
    with_library(app, move |lib| category::create(lib, parent, &name)).await
}

#[tauri::command]
async fn rename_image(app: AppHandle, id: i64, stem: String) -> Result<String, String> {
    with_library(app, move |lib| category::rename_image(lib, id, &stem)).await
}

#[tauri::command]
async fn rename_category(app: AppHandle, id: i64, name: String) -> Result<(), String> {
    with_library(app, move |lib| category::rename(lib, id, &name)).await
}

#[tauri::command]
async fn move_category(app: AppHandle, id: i64, parent: Option<i64>) -> Result<(), String> {
    with_library(app, move |lib| category::move_to(lib, id, parent)).await
}

#[tauri::command]
async fn delete_category(app: AppHandle, id: i64) -> Result<category::Deleted, String> {
    with_library(app, move |lib| category::delete(lib, id)).await
}

#[tauri::command]
async fn merge_category(app: AppHandle, id: i64, into: i64) -> Result<category::Merged, String> {
    with_library(app, move |lib| category::merge(lib, id, into)).await
}

#[tauri::command]
fn set_categories_collapsed(
    current: State<Current>,
    ids: Vec<i64>,
    collapsed: bool,
) -> Result<(), String> {
    current
        .0
        .with(|lib| category::set_collapsed(lib, &ids, collapsed))
}

#[tauri::command]
fn image_tags(current: State<Current>, ids: Vec<i64>) -> Result<Vec<tag::Counted>, String> {
    current.0.with(|lib| tag::of(lib, &ids))
}

#[tauri::command]
fn add_tag(current: State<Current>, ids: Vec<i64>, name: String) -> Result<gallery::Tag, String> {
    current.0.with(|lib| tag::add(lib, &ids, &name))
}

#[tauri::command]
fn remove_tag(current: State<Current>, ids: Vec<i64>, tag_id: i64) -> Result<(), String> {
    current.0.with(|lib| tag::remove(lib, &ids, tag_id))
}

#[tauri::command]
fn rename_tag(current: State<Current>, id: i64, name: String) -> Result<gallery::Tag, String> {
    current.0.with(|lib| tag::rename(lib, id, &name))
}

#[tauri::command]
fn set_tag_reading(current: State<Current>, id: i64, reading: String) -> Result<String, String> {
    current.0.with(|lib| tag::set_reading(lib, id, &reading))
}

#[tauri::command]
fn set_category_reading(
    current: State<Current>,
    id: i64,
    reading: String,
) -> Result<String, String> {
    current
        .0
        .with(|lib| category::set_reading(lib, id, &reading))
}

#[tauri::command]
fn merge_tag(current: State<Current>, from: i64, into: i64) -> Result<(), String> {
    current.0.with(|lib| tag::merge(lib, from, into))
}

#[tauri::command]
fn delete_tag(current: State<Current>, id: i64) -> Result<(), String> {
    current.0.with(|lib| tag::delete(lib, id))
}

#[tauri::command]
fn list_smart_folders(current: State<Current>) -> Result<Vec<smart_folder::SmartFolder>, String> {
    current.0.with(|lib| smart_folder::list(lib))
}

#[tauri::command]
fn create_smart_folder(
    current: State<Current>,
    name: String,
    filter: String,
) -> Result<smart_folder::SmartFolder, String> {
    current
        .0
        .with(|lib| smart_folder::create(lib, &name, &filter))
}

#[tauri::command]
fn rename_smart_folder(
    current: State<Current>,
    id: i64,
    name: String,
) -> Result<smart_folder::SmartFolder, String> {
    current.0.with(|lib| smart_folder::rename(lib, id, &name))
}

#[tauri::command]
fn delete_smart_folder(current: State<Current>, id: i64) -> Result<(), String> {
    current.0.with(|lib| smart_folder::delete(lib, id))
}

#[tauri::command]
fn load_trash(current: State<Current>) -> Result<Vec<gallery::Image>, String> {
    current.0.with(|lib| gallery::trash(lib))
}

#[tauri::command]
async fn trash_images(app: AppHandle, ids: Vec<i64>) -> Result<trash::Done, String> {
    with_library(app, move |lib| trash::trash(lib, &ids)).await
}

#[tauri::command]
async fn restore_images(app: AppHandle, ids: Vec<i64>) -> Result<trash::Restored, String> {
    with_library(app, move |lib| trash::restore(lib, &ids)).await
}

#[tauri::command]
async fn purge_images(app: AppHandle, ids: Vec<i64>) -> Result<trash::Done, String> {
    with_library(app, move |lib| trash::purge(lib, &ids)).await
}

#[tauri::command]
async fn empty_trash(app: AppHandle) -> Result<trash::Done, String> {
    with_library(app, trash::empty).await
}

#[tauri::command]
async fn merge_images(
    app: AppHandle,
    keep: i64,
    remove: Vec<i64>,
    category: Option<i64>,
    tags: Vec<i64>,
) -> Result<merge::Merged, String> {
    let _held = windows::settle(&app, &[BOARD])
        .await
        .map_err(|e| format!("ボードを保存できないため、まとめられません（{e}）"))?;
    let merged = with_library(app.clone(), move |lib| {
        merge::merge(lib, keep, &remove, category, &tags)
    })
    .await?;
    log::info!(
        "1枚にまとめました：残す画像 {keep}、ゴミ箱 {}枚、移せない画像 {}枚、ボード {}件",
        merged.trashed.len(),
        merged.failed.len(),
        merged.boards.len()
    );
    if !merged.boards.is_empty() {
        if let Err(e) = app.emit_to(BOARD, "board-replaced", &merged.replaced) {
            log::warn!("ボードに配置の置き換えを知らせられません：{e}");
        }
    }
    Ok(merged)
}

#[tauri::command]
fn load_missing(current: State<Current>) -> Result<Vec<gallery::Image>, String> {
    current.0.with(|lib| gallery::missing(lib))
}

#[tauri::command]
async fn scan_library(app: AppHandle) -> Result<sync::Report, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _wait = app.state::<backfill::Gate>().inner().wait();
        let current = app.state::<Current>();
        let r = sync::scan(&*current.0, |done, total| {
            if let Err(e) = app.emit("scan-progress", ImportProgress { done, total }) {
                log::warn!("差分検出の進み具合を送れません：{e}");
            }
        })
        .and_then(|mut r| {
            if settings_file(&app).is_ok_and(|f| settings::load(&f).set_aside_unsupported) {
                current
                    .0
                    .with(|lib| skipped::set_aside_after_scan(lib, &mut r.skipped))?;
            }
            Ok(r)
        });
        app.state::<calc::Calc>().wake();
        let r = r?;
        log::info!(
            "差分を反映しました：登録 {}、移動 {}、更新 {}、見つからない {}、スキップ {}件",
            r.added,
            r.moved,
            r.updated,
            r.missing,
            r.skipped.len()
        );
        notify_board(&app);
        Ok(r)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_aside_unsupported(
    app: AppHandle,
    paths: Vec<PathBuf>,
) -> Result<Vec<import::Skipped>, String> {
    with_library(app, move |lib| {
        let mut list: Vec<_> = paths
            .into_iter()
            .map(|path| import::Skipped {
                path,
                reason: import::Reason::Unsupported,
            })
            .collect();
        skipped::set_aside(lib, &mut list);
        Ok(list)
    })
    .await
}

#[tauri::command]
async fn tidy_duplicate(
    app: AppHandle,
    path: PathBuf,
    existing: i64,
    keep_registered: bool,
) -> Result<(), String> {
    with_library(app, move |lib| {
        skipped::tidy(lib, &path, existing, keep_registered)
    })
    .await
}

#[tauri::command]
async fn backup_library(app: AppHandle, path: PathBuf) -> Result<(), String> {
    with_library(app, move |lib| {
        library::backup(lib, &path)?;
        log::info!("DB を書き出しました：{}", path.display());
        Ok(())
    })
    .await
}

#[tauri::command]
async fn inspect_backup(app: AppHandle, path: PathBuf) -> Result<restore::Inspected, String> {
    with_library(app, move |lib| restore::inspect(lib, &path)).await
}

#[tauri::command]
async fn restore_library(app: AppHandle, path: PathBuf) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _wait = app.state::<backfill::Gate>().inner().wait();
        let calc = app.state::<calc::Calc>();
        calc.pause();
        let current = app.state::<Current>();
        let mut slot = current.0.lock().unwrap_or_else(PoisonError::into_inner);
        let result = restore::restore(&mut slot, &path);
        match &result {
            Ok(()) => log::info!("管理情報を戻しました：{}", path.display()),
            Err(e) => log::warn!("管理情報を戻せません：{e}"),
        }
        if result.is_err() && slot.is_some() {
            calc.wake();
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn forget_images(app: AppHandle, ids: Vec<i64>) -> Result<trash::Done, String> {
    with_library(app, move |lib| sync::forget(lib, &ids)).await
}

#[tauri::command]
async fn backfill_sources(app: AppHandle) -> Result<backfill::Counts, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = app
            .state::<backfill::Gate>()
            .run(&*app.state::<Current>().0, |c| {
                if let Err(e) = app.emit_to("main", "backfill-progress", c) {
                    log::warn!("元URLの補完の進み具合を送れません：{e}");
                }
            })?;
        log::info!("元URLを補完しました：{c:?}");
        Ok(c)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_backfill(gate: State<backfill::Gate>) {
    gate.cancel();
}

async fn with_library<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&mut Library) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _wait = app.state::<backfill::Gate>().inner().wait();
        app.state::<Current>().0.with(f)
    })
    .await
    .map_err(|e| e.to_string())?;
    notify_board(&handle);
    handle.state::<calc::Calc>().wake();
    result
}

#[derive(Clone, Serialize)]
struct ImportProgress {
    done: usize,
    total: usize,
}

#[tauri::command]
async fn import_paths(
    app: AppHandle,
    paths: Vec<PathBuf>,
    category: Option<i64>,
) -> Result<import::Report, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _wait = app.state::<backfill::Gate>().inner().wait();
        let current = app.state::<Current>();
        let report = import::import_paths(&*current.0, &paths, category, |done, total| {
            if let Err(e) = app.emit("import-progress", ImportProgress { done, total }) {
                log::warn!("取り込みの進み具合を送れません：{e}");
            }
        });
        app.state::<calc::Calc>().wake();
        let report = report?;
        log::info!(
            "取り込みました：{}枚、スキップ {}件",
            report.added,
            report.skipped.len()
        );
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            terminate::install(app.handle());
            let models = manifest_file(app.handle()).and_then(|f| manifest::read(&f));
            if let Err(e) = &models {
                log::error!("model.json を読めないため、類似画像検索を使えません：{e}");
            }
            let env = calc_env(app.handle(), models.clone().ok());
            let lib = app.state::<Current>().0.clone();
            app.manage(calc::Calc::spawn(env, lib));
            app.manage(Models(models));
            Ok(())
        })
        .menu(|app| {
            let s = settings_file(app)
                .map(|file| settings::load(&file))
                .unwrap_or_default();
            menu::build(
                app,
                s.board_enabled,
                s.similarity_enabled,
                true,
                s.hide_mode,
            )
        })
        .on_menu_event(|app, event| {
            if event.id() == menu::QUIT {
                windows::quit(app);
                return;
            }
            if event.id() == menu::HIDE_MODE {
                toggle_hide_mode(app);
                return;
            }
            if event.id() == menu::HELP {
                windows::show_help(app);
                return;
            }
            // キーと同じ項目は手前のウィンドウに効かせる。メニューを開いても手前のウィンドウは変わらない（NFR-12）
            if let Some(edit) = menu::KEYS.iter().find(|id| event.id() == **id) {
                let front = app
                    .webview_windows()
                    .into_values()
                    .find(|w| w.is_focused().unwrap_or(false));
                if let Some(w) = front {
                    if let Err(e) = app.emit_to(w.label(), "edit-menu", edit) {
                        log::warn!("メニューの操作を画面に送れません（{edit}）：{e}");
                    }
                }
                return;
            }
            for id in [
                menu::SWITCH_LIBRARY,
                menu::OPEN_BOARD,
                menu::ADD_TO_BOARD,
                menu::FIND_SIMILAR,
                menu::FIND_ORIGIN_GROUPS,
                menu::SEARCH_GOOGLE,
            ] {
                if event.id() == id {
                    if let Err(e) = app.emit_to("main", id, ()) {
                        log::warn!("メニューの操作を画面に送れません（{id}）：{e}");
                    }
                }
            }
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { .. } if window.label() == windows::HELP => {}
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if window.label() == BOARD {
                    windows::close_board_after_save(window.app_handle());
                } else {
                    windows::quit(window.app_handle());
                }
            }
            WindowEvent::Focused(focused) if window.label() == "main" => {
                windows::update_gallery(window.app_handle(), |g| g.front = *focused);
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if window.label() == BOARD => {
                windows::track_board_frame(window);
            }
            WindowEvent::Destroyed => {
                if window.label() == BOARD {
                    windows::remember_board_frame(window.app_handle());
                }
                window.state::<settle::Settle>().gone(window.label());
                if window.label() == "main" {
                    window.app_handle().exit(0);
                }
            }
            _ => {}
        })
        .manage(Current::default())
        .manage(Reveal::default())
        .manage(settle::Settle::default())
        .manage(windows::BoardFrame::default())
        .manage(Mutex::new(windows::GalleryState::default()))
        .manage(backfill::Gate::default())
        .manage(origin::Search::default())
        .invoke_handler(tauri::generate_handler![
            list_recent_libraries,
            missing_recent_libraries,
            forget_recent_library,
            load_settings,
            save_settings,
            model_size,
            missing_models,
            prepare_models,
            features_status,
            similar_images,
            similar_to_file,
            image_pose,
            find_origin_groups,
            cancel_origin_groups,
            retry_features,
            windows::report_gallery,
            location_warning,
            create_library,
            loose_clips,
            open_library,
            import_paths,
            load_gallery,
            image_detail,
            show_in_finder,
            open_in_app,
            open_source_url,
            search_google,
            open_help_link,
            set_memo,
            set_rating,
            set_hidden,
            set_category,
            rename_image,
            create_category,
            rename_category,
            move_category,
            delete_category,
            merge_category,
            set_categories_collapsed,
            image_tags,
            add_tag,
            remove_tag,
            rename_tag,
            set_tag_reading,
            set_category_reading,
            merge_tag,
            delete_tag,
            list_smart_folders,
            create_smart_folder,
            rename_smart_folder,
            delete_smart_folder,
            load_trash,
            trash_images,
            merge_images,
            restore_images,
            purge_images,
            empty_trash,
            load_missing,
            scan_library,
            set_aside_unsupported,
            tidy_duplicate,
            forget_images,
            backup_library,
            inspect_backup,
            restore_library,
            backfill_sources,
            cancel_backfill,
            windows::show_board_window,
            windows::set_board_display,
            list_boards,
            open_board,
            create_board,
            rename_board,
            delete_board,
            save_board,
            add_to_board,
            drop_on_board,
            take_board_reveal,
            board_sources,
            show_in_gallery,
            windows::flush_ready,
            windows::flush_done,
            windows::close_board_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 画面からはライブラリの画像とサムネイルを読めてdbとゴミ箱とライブラリの外は読めない() {
        let app = tauri::test::mock_app();
        let root = std::path::Path::new("/Volumes/外付け/参考 [資料]");
        allow_assets(app.handle(), root).unwrap();
        let scope = app.asset_protocol_scope();

        for ok in ["ポーズ/座り/a.jpg", "_未分類/b.png", ".kura/thumbs/abc.jpg"] {
            assert!(scope.is_allowed(root.join(ok)), "{ok}");
        }
        for ng in [
            ".kura/kura.db",
            ".kura/kura.db-wal",
            ".kura/kura.db-shm",
            ".kura/features.db",
            ".kura/features.db-wal",
            ".kura/features.db-shm",
            ".kura/trash/1.jpg",
        ] {
            assert!(!scope.is_allowed(root.join(ng)), "{ng}");
        }
        assert!(!scope.is_allowed("/Volumes/外付け/a.jpg"));
    }
}
