# .clip のライブラリ

利用者は .clip のライブラリに CLIP STUDIO PAINT のファイル（.clip）を入れられる。Kura は .clip に埋め込まれたプレビューからサムネイルを作り、キャンバスの大きさを幅と高さにする。CLIP STUDIO PAINT で描いて中身が変わった .clip は、差分の確認で同じ資料として新しくなる。.clip のライブラリでは、アイデアボードと類似画像検索の入口を出さない。作業フォルダをそのまま .clip のライブラリにでき、.clip を既定のアプリで開ける（FR-103、FR-803、FR-804）。

## Sub-features

- `clip-import`：.clip のライブラリにフォルダを取り込むと、.clip だけが入り、画像は「対応していない形式です」でスキップされる
- `clip-update`：ライブラリの中の .clip の中身を変えて「差分を確認」を押すと、同じ行の幅・高さ・代表色・サムネイルが新しくなる
- `clip-detail`：詳細パネルに `CLIP ・ <キャンバスの幅> × <高さ> ・ <サイズ>` と主要な色が出る。拡大表示はサムネイルを出す
- `clip-workfolder`：中身のある作業フォルダを選ぶと、直下の .clip の件数を出して確かめる。「キャンセル」では何も変えない。「移して作る」で直下の .clip が `_未分類/` へ移り、サブフォルダがカテゴリになり、直下の画像は動かずスキップの一覧に出る
- `clip-open`：詳細パネルの「CLIP STUDIO PAINTで開く」で、CLIP STUDIO PAINT がその .clip を開く。描いて ⌘S で保存し「差分を確認」を押すと、サムネイルが新しくなる
- `clip-entrances`：ヘッダーに「アイデアボード」がなく、取り込みのボタンが「ファイルを取り込む」になる。メニューバーの「ファイル」と「ウインドウ」にボード、類似画像検索、「Google 画像検索で探す」の項目がなく、右クリックのメニューにも「Google 画像検索で探す」がない。画像のライブラリへ切り替えると、どれも戻る（2026-12-05 の `sw-1`）

## How to get to it (user POV)

- 選択画面で「.clip のライブラリ」を選び、「新しいライブラリを作る」で作業フォルダを選ぶ（ダイアログの題は「作業フォルダを選ぶ」）
- 詳細パネルの下のほうの「CLIP STUDIO PAINTで開く」

- 選択画面の種類の欄で「.clip のライブラリ」を選び、「新しいライブラリを作る」（library.md の `library-create-kind`）
- ヘッダーの「フォルダを取り込む」
- サイドバーの「カテゴリ」の右の「差分を確認」
- 一覧のサムネイルを押す・ダブルクリックする

## Driving it with computer-use

Preconditions:

- `$V launch <id> empty` で起動し、library.md の「種類を選んで作る」で `runs/<id>/lib` を .clip のライブラリにする。
- `uv run scripts/gen_clip.py .claude/tmp/verify-kura/runs/<id>/src` で、赤.clip（2000 × 3000）、青.clip（3000 × 2000）、緑.png を作る。

- **取り込む。** 「フォルダを取り込む」で `runs/<id>/src` を選ぶ。ステータスバーに「完了：取り込み 2枚」「注意：スキップ 1件」。一覧に赤（縦長）と青（横長）。`$V db <id> "select file_name, width, height, color from images"` が `赤.clip|2000|3000|#ff0000` と `青.clip|3000|2000|#0000ff`。
- **中身を変える。** `cp dev-library/clip/gigbag.clip runs/<id>/lib/src/赤.clip`（利用者の見本の写し。見本そのものは開かない・変えない）。「差分を確認」を押す。ステータスバーに「完了：差分を反映（更新 1件）」、一覧の赤が見本の絵になる。`赤.clip` の行が `2894|4093`。
- **詳細と拡大表示。** その絵を押すと、詳細パネルに `CLIP ・ 2894 × 4093 ・ 31.4 MB` と見本の色。ダブルクリックで拡大表示に同じ絵が出る。
- **入口。** ヘッダーに「アイデアボード」がない。`app_menu` の list で「ファイル」に「ボードに追加…」「似た画像を探す」、「ウインドウ」に「アイデアボードを開く」がない。

- **作業フォルダから作る。** `$V launch <id> empty` の後、`uv run scripts/gen_clip.py runs/<id>/lib` で `lib/` に 赤.clip、青.clip、緑.png を作り、`mkdir runs/<id>/lib/作品 && cp dev-library/clip/gigbag.clip runs/<id>/lib/作品/`。選択画面で「.clip のライブラリ」→「新しいライブラリを作る」→ `runs/<id>/lib`。確認に「直下にある .clip 2件」。「移して作る」で、ステータスバーに「完了：差分を反映（登録 3枚、カテゴリ追加 1件）」「エラー：登録できない 1件」（緑.png）。`ls` で 赤.clip、青.clip が `_未分類/` に、gigbag.clip が `作品/` に、緑.png が直下に残る。`$V db` で `gigbag.clip|作品|2894|4093`、`pending_ops` は 0
- **CLIP STUDIO PAINT で開く。** 利用者に CLIP STUDIO PAINT の操作の許可（`request_access` に CLIP STUDIO PAINT）をもらう。gigbag.clip を選び、詳細パネルをスクロールして「CLIP STUDIO PAINTで開く」。CSP の起動に約20秒。レイヤーのフォルダーを選んだままだと描けないので、メニュー「レイヤー」→「新規レイヤー」→「ラスターレイヤー…」で足し、`p`（ペン）で `left_mouse_down` → 数回の `mouse_move` → `left_mouse_up` で線を引く。⌘S で上書き保存し、Kura で「差分を確認」。「完了：差分を反映（更新 1件）」と、サムネイルに描いた線
- **後片付け。** CSP はメニュー「CLIP STUDIO PAINT」→「CLIP STUDIO PAINT を終了」→「保存しない」（⌘Q は computer-use が拒む）

## Gotchas

- `dev-library/` は git の対象外で、利用者が置いた見本がある。読むのは写しを作るときだけにし、`stat` で更新日時が変わっていないことを最後に確かめる。
- 作業フォルダは run の `lib/` に作る。`$V db` は `runs/<id>/lib` しか読まない（2026-12-05 の `wf-1` では別のフォルダに作り、`lib` を symlink にして読んだ）
- CLIP STUDIO PAINT で開いたままの .clip を Kura で別のカテゴリへ移すと、次の ⌘S で CSP が保存のダイアログを出し、移す前のフォルダを既定にする（2026-12-05、5.2.0）。保存すると元の場所に別のファイルができる。検証では「キャンセル」する
- 拡大表示はサムネイル（幅320）を引き伸ばすので、粗く見えるのは仕様。
