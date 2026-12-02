use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use objc2_app_kit::NSWindow;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window,
};

use crate::{backfill, menu, settings, settings_file, settle, Reveal, BOARD};

const SETTLE_TIMEOUT: Duration = Duration::from_secs(30);

pub(crate) async fn settle(app: &AppHandle, labels: &[&str]) -> Result<Held, String> {
    let round = app.state::<settle::Settle>().begin(labels)?;
    log::info!(
        "保存を待ちます：{:?}",
        round.requests.iter().map(|(l, _)| l).collect::<Vec<_>>()
    );
    let held = Held {
        app: app.clone(),
        labels: round.requests.iter().map(|(l, _)| l.clone()).collect(),
    };
    for (label, id) in &round.requests {
        app.emit_to(label.as_str(), "flush", id)
            .map_err(|e| format!("保存を頼めません（{e}）"))?;
    }
    tauri::async_runtime::spawn_blocking(move || round.wait(SETTLE_TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
        .inspect_err(|e| log::warn!("保存を待てなかったので操作を中止しました：{e}"))?;
    Ok(held)
}

pub(crate) struct Held {
    app: AppHandle,
    labels: Vec<String>,
}

impl Drop for Held {
    fn drop(&mut self) {
        for label in &self.labels {
            let _ = self.app.emit_to(label.as_str(), "release", ());
        }
    }
}

#[tauri::command]
pub(crate) fn flush_ready(window: Window, settle: State<settle::Settle>) {
    settle.ready(window.label());
}

#[tauri::command]
pub(crate) fn flush_done(
    window: Window,
    settle: State<settle::Settle>,
    id: u64,
    error: Option<String>,
) {
    settle.reply(window.label(), id, error.map_or(Ok(()), Err));
}

#[tauri::command]
pub(crate) async fn close_board_window(app: AppHandle) -> Result<(), String> {
    let gate = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        drop(gate.state::<backfill::Gate>().inner().wait())
    })
    .await
    .map_err(|e| e.to_string())?;
    let _held = settle(&app, &[BOARD]).await?;
    close_board(&app);
    Ok(())
}

pub(crate) fn quit(app: &AppHandle) {
    quit_then(app, |app, ok| {
        if ok {
            app.exit(0);
        }
    });
}

pub(crate) fn quit_then(app: &AppHandle, done: impl FnOnce(&AppHandle, bool) + Send + 'static) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let ok = settle(&app, &[BOARD, "main"]).await.is_ok();
        if ok {
            // 終了ではボードのウィンドウの Destroyed が届くとは限らないので、ここでも枠を保存する
            remember_board_frame(&app);
            log::info!("保存を終えたので終了します");
        }
        done(&app, ok);
    });
}

pub(crate) fn close_board_after_save(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(_held) = settle(&app, &[BOARD]).await {
            close_board(&app);
        }
    });
}

pub(crate) fn close_board(app: &AppHandle) {
    app.state::<Reveal>()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    if let Some(w) = app.get_webview_window(BOARD) {
        if let Err(e) = w.destroy() {
            log::warn!("アイデアボードを閉じられません：{e}");
        }
    }
}

/// 同期のコマンドでウィンドウを作ると止まる環境があるので async にする
#[tauri::command]
pub(crate) async fn show_board_window(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(BOARD) {
        return w
            .unminimize()
            .and_then(|_| w.show())
            .and_then(|_| w.set_focus())
            .map_err(|e| e.to_string());
    }
    let display = settings_file(&app)
        .map(|file| settings::load(&file).board_window)
        .unwrap_or_default();
    let open = || {
        // 枠と不透明度を当て終えてから見せる。先に見せると、前の位置に不透明なまま一瞬出る
        let w = WebviewWindowBuilder::new(&app, BOARD, WebviewUrl::App("index.html".into()))
            .title("アイデアボード")
            .inner_size(1100.0, 640.0)
            .min_inner_size(480.0, 320.0)
            .always_on_top(pinned(&app, display.always_on_top))
            .visible(false)
            .disable_drag_drop_handler()
            .build()?;
        if let Err(e) = place_board(&app, &w, display.frame) {
            log::warn!("アイデアボードの位置と大きさを戻せません：{e}");
        }
        set_alpha(&w, display.alpha())?;
        w.show()?;
        w.set_focus()
    };
    open().map_err(|e| format!("アイデアボードを開けません（{e}）"))
}

fn screens(app: &AppHandle) -> tauri::Result<Vec<settings::Rect>> {
    let rect = |m: &tauri::Monitor| {
        let scale = m.scale_factor();
        let area = m.work_area();
        let position = area.position.to_logical::<f64>(scale);
        let size = area.size.to_logical::<f64>(scale);
        settings::Rect {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        }
    };
    let mut all: Vec<_> = app.available_monitors()?.iter().map(rect).collect();
    let home = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .and_then(|m| all.iter().position(|r| *r == rect(&m)));
    if let Some(home) = home {
        all.swap(0, home);
    }
    Ok(all)
}

fn frame_of(w: &Window) -> tauri::Result<settings::Rect> {
    let scale = w.scale_factor()?;
    let position = w.outer_position()?.to_logical::<f64>(scale);
    let size = w.outer_size()?.to_logical::<f64>(scale);
    Ok(settings::Rect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

fn place_board(
    app: &AppHandle,
    w: &WebviewWindow,
    saved: Option<settings::Rect>,
) -> tauri::Result<()> {
    let outer = frame_of(&w.as_ref().window())?;
    let Some(placed) = settings::place(saved, (outer.width, outer.height), &screens(app)?) else {
        return Ok(());
    };
    // set_size は中身の大きさを取るので、タイトルバーの分を引く
    let inner = w.inner_size()?.to_logical::<f64>(w.scale_factor()?);
    w.set_size(LogicalSize::new(
        placed.width - (outer.width - inner.width),
        placed.height - (outer.height - inner.height),
    ))?;
    w.set_position(LogicalPosition::new(placed.x, placed.y))
}

/// ウィンドウ全体（タイトルバーを含む）の不透明度を変える（FR-707）。Tauri には全体に効く設定がないので
/// NSWindow に直接渡す（https://github.com/kk6/kura/tree/3ac2b5490799b746cf8394110b8b750a1e18e32b/spikes/board-native で確かめた方法）。クリックを背後へ通す設定には触れない
fn set_alpha(w: &WebviewWindow, alpha: f64) -> tauri::Result<()> {
    let window = w.clone();
    w.run_on_main_thread(move || match window.ns_window() {
        // SAFETY: NSWindow は Tauri が持つ。メインスレッドのこの場だけで使い、ポインターを外へ持ち出さない
        Ok(ns) => unsafe { &*ns.cast::<NSWindow>() }.setAlphaValue(alpha),
        Err(e) => log::warn!("アイデアボードの不透明度を変えられません：{e}"),
    })
}

#[derive(Default)]
pub(crate) struct BoardFrame(Mutex<Option<settings::Rect>>);

pub(crate) fn track_board_frame(w: &Window) {
    let usual = w.is_visible().unwrap_or(false)
        && !w.is_minimized().unwrap_or(true)
        && !w.is_fullscreen().unwrap_or(true);
    if !usual {
        return;
    }
    if let Ok(frame) = frame_of(w) {
        *w.state::<BoardFrame>()
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(frame);
    }
}

pub(crate) fn remember_board_frame(app: &AppHandle) {
    let frame = *app
        .state::<BoardFrame>()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let Some(frame) = frame else { return };
    let saved = settings_file(app).and_then(|file| {
        settings::update(&file, |s| s.board_window.frame = Some(frame)).map_err(|e| e.to_string())
    });
    if let Err(e) = saved {
        log::warn!("アイデアボードの位置と大きさを保存できません：{e}");
    }
}

#[tauri::command]
pub(crate) fn set_board_display(
    app: AppHandle,
    window: WebviewWindow,
    always_on_top: bool,
    opacity: u8,
) -> Result<(), String> {
    if window.label() != BOARD {
        return Err("アイデアボードのウィンドウからだけ変えられます".into());
    }
    if !settings::OPACITY.contains(&opacity) {
        return Err("不透明度は30〜100%の範囲で指定してください".into());
    }
    settings::update(&settings_file(&app)?, |s| {
        s.board_window.always_on_top = always_on_top;
        s.board_window.opacity = opacity;
    })
    .map_err(|e| format!("表示の設定を保存できません（{e}）"))?;
    window
        .set_always_on_top(pinned(&app, always_on_top))
        .and_then(|_| set_alpha(&window, f64::from(opacity) / 100.0))
        .map_err(|e| format!("表示を変えられません（{e}）"))
}

#[derive(Default, Clone, Copy)]
pub(crate) struct GalleryState {
    pub(crate) front: bool,
    gallery: bool,
    addable: bool,
    similar: bool,
    trash: bool,
    google: bool,
    dialog: bool,
}

fn menu_states(g: &GalleryState) -> [(&'static str, bool); 8] {
    let front = g.front && g.gallery;
    let image = front && !g.dialog;
    [
        (menu::ADD_TO_BOARD, image && g.addable),
        (menu::FIND_SIMILAR, image && g.similar),
        (menu::SEARCH_GOOGLE, image && g.google),
        (menu::TRASH, image && g.trash),
        (menu::SETTINGS, front),
        (menu::FIND, front),
        (menu::DETAIL, front),
        (menu::HIDE_MODE, front),
    ]
}

pub(crate) fn update_gallery(app: &AppHandle, change: impl FnOnce(&mut GalleryState)) {
    let g = {
        let state = app.state::<Mutex<GalleryState>>();
        let mut g = state.lock().unwrap_or_else(PoisonError::into_inner);
        change(&mut g);
        *g
    };
    for (id, enabled) in menu_states(&g) {
        if let Err(e) = menu::enable(app, id, enabled) {
            log::warn!("メニューの項目（{id}）の有効・無効を変えられません：{e}");
        }
    }
}

fn pinned(app: &AppHandle, always_on_top: bool) -> bool {
    always_on_top
        && !app
            .state::<Mutex<GalleryState>>()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .dialog
}

#[tauri::command]
pub(crate) fn report_gallery(
    app: AppHandle,
    gallery: bool,
    addable: bool,
    similar: bool,
    trash: bool,
    google: bool,
    dialog: bool,
) {
    update_gallery(&app, |g| {
        g.gallery = gallery;
        g.addable = addable;
        g.similar = similar;
        g.trash = trash;
        g.google = google;
        g.dialog = dialog;
    });
    let Some(w) = app.get_webview_window(BOARD) else {
        return;
    };
    let always_on_top = settings_file(&app)
        .map(|file| settings::load(&file).board_window.always_on_top)
        .unwrap_or_default();
    if let Err(e) = w.set_always_on_top(pinned(&app, always_on_top)) {
        log::warn!("アイデアボードの最前面の固定を変えられません：{e}");
    }
}

pub(crate) const HELP: &str = "help";

pub(crate) fn show_help(app: &AppHandle) {
    let app = app.clone();
    // メニューの処理の中でウィンドウを作ると止まる環境があるので、別のタスクで作る
    tauri::async_runtime::spawn(async move {
        let shown = match app.get_webview_window(HELP) {
            Some(w) => w
                .unminimize()
                .and_then(|_| w.show())
                .and_then(|_| w.set_focus()),
            None => WebviewWindowBuilder::new(&app, HELP, WebviewUrl::App("index.html".into()))
                .title(format!("{} ヘルプ", app.package_info().name))
                .inner_size(880.0, 760.0)
                .min_inner_size(480.0, 320.0)
                .disable_drag_drop_handler()
                .build()
                .map(|_| ()),
        };
        if let Err(e) = shown {
            log::error!("ヘルプを開けません：{e}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn enabled(g: GalleryState) -> Vec<&'static str> {
        menu_states(&g)
            .into_iter()
            .filter(|(_, on)| *on)
            .map(|(id, _)| id)
            .collect()
    }

    const ALL: GalleryState = GalleryState {
        front: true,
        gallery: true,
        addable: true,
        similar: true,
        trash: true,
        google: true,
        dialog: false,
    };

    #[test]
    fn ギャラリーが手前なら画面の操作を押せ_画像の操作は押せる画像を選んだときだけ押せる() {
        assert_eq!(
            enabled(ALL),
            [
                menu::ADD_TO_BOARD,
                menu::FIND_SIMILAR,
                menu::SEARCH_GOOGLE,
                menu::TRASH,
                menu::SETTINGS,
                menu::FIND,
                menu::DETAIL,
                menu::HIDE_MODE
            ]
        );
        let none = GalleryState {
            addable: false,
            similar: false,
            trash: false,
            google: false,
            ..ALL
        };
        assert_eq!(
            enabled(none),
            [menu::SETTINGS, menu::FIND, menu::DETAIL, menu::HIDE_MODE]
        );
        let google_only = GalleryState {
            google: true,
            ..none
        };
        assert!(enabled(google_only).contains(&menu::SEARCH_GOOGLE));
        assert!(!enabled(google_only).contains(&menu::TRASH));
    }

    #[test]
    fn ダイアログの間は画像の操作を押せない() {
        assert_eq!(
            enabled(GalleryState {
                dialog: true,
                ..ALL
            }),
            [menu::SETTINGS, menu::FIND, menu::DETAIL, menu::HIDE_MODE]
        );
    }

    #[test]
    fn ボードかヘルプが手前か_ライブラリ選択画面なら何も押せない() {
        assert!(enabled(GalleryState {
            front: false,
            ..ALL
        })
        .is_empty());
        assert!(enabled(GalleryState {
            gallery: false,
            ..ALL
        })
        .is_empty());
    }
}
