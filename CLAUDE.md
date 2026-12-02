# Kura

イラスト制作用の参考画像を、ローカルで取り込み・整理・検索し、作画中に参照するための個人用 macOS デスクトップアプリ。

## まず読むもの

- `docs/requirements.md`：要件定義書。機能要件には FR-xxx、非機能要件には NFR-xx の ID が付いている。アプリが何をするかだけを書く
- `docs/adr/`：設計判断の記録（ADR）。判断の理由と、比べて却下した案を書く。データの保全、互換性、外部への通信、戻すのに手間がかかる設計の判断だけを書く。一覧は `docs/adr/README.md`
- `GLOSSARY.md`：用語集。文書と画面の文言で使う言葉と、使わない言い方
- `docs/design.md`：デザインの決まり。画面に手を入れる前に必ず読む
- `docs/user-guide.md`：利用者向けの使い方。画面の動きや文言を変えたら合わせて直す

要件定義書の「未決事項」に関わる判断が必要になったら、実装で決めずに質問する。決まったことは、何をするかを `docs/requirements.md` に、新しい用語を `GLOSSARY.md` に書き戻す。ADR を書く種類の判断なら、理由と比べた案を `docs/adr/` に書き（書き方は `docs/adr/README.md`）、requirements.md からリンクする。

操作と表示（キー、選び方、並べ方、文言、配置）は、利用者が変えたいと言ったらそれが決定になる。過去の ADR や requirements.md の記述を理由に引き止めない。実装と `docs/requirements.md`、`docs/user-guide.md` を直し、ADR は書かない。古い ADR がその操作を決めていたら、新しい ADR で上書きせずに消す（`docs/adr/README.md`）。

## 技術構成

- アプリ基盤：Tauri 2
- 画面：React + TypeScript
- OS に関わる処理（ファイル操作、DB、サムネイル生成、URL からのダウンロード）：Rust
- データ保存：SQLite（ライブラリ内の `.kura/` に置く）
- 機械学習（骨格推定、画像埋め込み、構図の特徴量）：Python の別プロセス。環境管理は uv。配布時は PyInstaller の onedir の形で `.app` に同梱する（`docs/requirements.md` の4章）

想定するディレクトリ構成：

```
src/          React（画面）
src-tauri/    Rust（Tauri 本体）
ml/           Python（特徴量の計算）
docs/         要件定義書、デザインの決まり
scripts/      開発用スクリプト（ダミーライブラリの生成など）
homepage/     紹介ページ（GitHub Pages）。main に入ると .github/workflows/pages.yml が docs/images/ と tokens.css を添えて公開する
spikes/       使い捨てのプロトタイプ。結果は各 README と要件定義書の4章にある。本体のコードから参照しない
```

## コマンド

初回は `npm install` と `npx playwright install webkit` を実行する。`npm install` はコミット前のフック（lefthook）も入れる。コミット前のフックは、コミットするファイルだけを Prettier、ESLint、rustfmt、ruff にかける。push 前のフックは、push する変更に `src/` や `e2e/` があれば `npm run test:e2e` を、`src-tauri/` があれば `cargo clippy -- -D warnings` と `cargo test` を流す。`git blame` で整形だけのコミットを飛ばすには `git config blame.ignoreRevsFile .git-blame-ignore-revs` を実行する。

- 開発サーバー（アプリ）：`npm run tauri dev`
- 開発サーバー（Tauri のコマンドをモックに差し替えた画面だけ）：`npm run dev:mock`（http://localhost:5173）。モックの応答は `src/mocks/ipc.ts` に書く
- ダミーライブラリの生成：`npm run dev-library -- <枚数>`（`dev-library/` に出力。空でないと止まる）
- 元URLの記録（拡張属性）を付けたダミー画像の生成：`uv run scripts/gen_source_urls.py <出力先>`（macOS だけ。通常の取り込み・重複・Finder・補完の確認用に分けて作る）
- 元が同じ画像（FR-610、FR-611）のしきい値の計測：(1) `uv run scripts/gen_same_origin.py <見本の写真のフォルダ> <出力先>` で、写真ごとに縮小・トリミング・彩度と明るさ・JPEG の再圧縮の写しを作る (2) 出力先を、`verify-kura` で隔離して起動したリリース版のライブラリの中に写し、類似画像検索を ON にして特徴量を計算させる (3) `uv run scripts/measure_same_origin.py <出力先> <ライブラリ>/.kura/features.db` で、変形の種類ごとと別の写真どうしの類似度の分布を出す。Pillow で真似たサムネイルは値がずれるので、アプリが計算した値を使う
- 元が同じ画像の組の見え方の確認（本物のライブラリで利用者が流す。DB は読むだけで開く）：`uv run scripts/origin_group_sizes.py <ライブラリ> --ids <id> ...` で、しきい値ごとの組の大きさの分布と、指定した画像の入った組の大きさを出す。しきい値を変える前に、一番大きい組の枚数を確かめる。`uv run scripts/pair_similarity.py <ライブラリ> <ファイル名> ...` で、指定した画像どうしの内容の類似度と、特徴量の有無を出す
- テスト（Rust）：`cargo test`（`src-tauri/` で実行）
- テスト（Rust、別のファイルシステム）：`hdiutil create -size 64m -fs ExFAT -volname KURAEX <名前>.dmg` で作ったイメージを `hdiutil attach -nobrowse` でマウントし、`KURA_TEST_DIR=<マウント先> cargo test fileops` で同じテストを流す（HFS+ や大文字・小文字を区別する APFS も同じ）
- テスト（画面の単体テスト）：`npm test`（Vitest。`src/**/*.test.ts` を流す）。保存のキューのプロパティベーステスト（`src/board/saveQueue.property.test.ts`、fast-check）も入る。落ちると、fast-check が seed、path と縮めた操作列を出す。`fc.assert` の引数に `seed` と `path` を渡すと、同じ操作列で流し直せる
- ミューテーションテスト（保存のキュー）：`npm run test:mutation`（StrykerJS。`src/board/saveQueue.ts` だけを変異させ、約10秒。報告は `.claude/tmp/stryker/saveQueue.html`）。`npm run test:mutation:known` は、自動の変異では作られない既知の誤り（`scripts/check-save-queue-mutants.mjs`）を1つずつ入れて、プロパティベーステストが落ちることを確かめる。どちらも CI では流さない。結果の読み方は `verify-board-save` の SKILL.md
- テスト（画面）：`npm run test:e2e`（モックの開発サーバーを Playwright の WebKit で開き、`test-results/` にスクリーンショット（`gallery.png` など）を保存する）
- 見た目が変わっていないことの確認：変更の前のコードで `npm run test:e2e` と `npm run screenshots:save` を流して基準（`test-results-baseline/`）を作り、変更の後に `npm run test:e2e` と `npm run screenshots:compare` を流す。1バイトでも違う画像、増えた画像、減った画像を出す。e2e のスペックは `e2e/fixtures.ts` の `test` を使う。動きを止めて撮るので、同じ画面は同じ画像になる
- ドキュメントのスクリーンショット：`KURA_DOCS_PHOTOS=<見本の写真のフォルダ> npm run docs:screenshots`（モックの開発サーバーに見本の写真を読ませ、Playwright の WebKit で開いて `docs/images/` に JPEG で撮り直す。`e2e/docs-screenshots.ts`。CI では流さない）
- ワーカーのビルド：`npm run worker:build`（PyInstaller の onedir で `ml/dist/kura-worker/` に作る。`npm run tauri build` の前にも自動で流れ、`.app` の `Contents/Resources/worker/` に入る。`tauri dev` と `cargo test` はビルドしない。`src-tauri/build.rs` が空の `ml/dist/kura-worker/` を作るので、なくてもビルドは止まらない）
- テスト（同梱したワーカー）：`npm run tauri build` の後に、`.app` の `Contents/Resources/worker/` の `kura-worker` と `model.json`、モデルを置いたフォルダを `KURA_WORKER`、`KURA_MANIFEST`、`KURA_MODEL_DIR` に渡し、`PATH=/usr/bin:/bin "$(command -v cargo)" test 同梱したワーカー -- --ignored`（`src-tauri/` で実行。uv のない `PATH` で流す）。モデルは `model.json` の `file.name` の名前で置く
- テスト（Python）：`uv run pytest`（`ml/` で実行）
- ワーカー（特徴量の計算）：初回に `uv sync --project ml` を実行する。開発版のアプリ（`npm run tauri dev`）は `ml/.venv/bin/python -m kura_worker` でワーカーを起動するので、`.venv` がないと計算を始められない。リポジトリのルートから `ml/.venv/bin/python -m kura_worker --manifest ml/model.json --model-dir <モデルのフォルダ>` で起動し、標準入力と標準出力で1行1件の JSON をやりとりする（形は `ml/src/kura_worker/__main__.py` と `src-tauri/src/worker.rs`）
- テスト（scripts/）：`uv run --with pillow --with numpy --with pytest pytest scripts/`
- 整形（TypeScript と設定ファイル）：`npm run format`（Prettier）
- 整形（Rust）：`cargo fmt`（`src-tauri/` で実行）
- 整形（Python）：`uvx ruff@0.17.3 format`
- Lint（TypeScript）：`npm run lint`（型検査、ESLint、Prettier の整形の確認、トークン以外の値の検出、ドキュメントの食い違いの検出）。ドキュメントの検査（`scripts/check-docs.mjs`）は、`docs/design.md` のトークンの表と `tokens.css` の名前と値、この CLAUDE.md と README.md の `npm run` のコマンドが `package.json` にあるか、Tauri のコマンド名が `main.rs` の `generate_handler!`、`src/mocks/ipc.ts`、画面の `invoke` で揃っているかを確かめる。アプリのバージョンが `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` とロックファイルで揃っているかも確かめる。終わったフェーズ（`docs/requirements.md` の9章の「（完了：<版>）」）の作業文書と README に途中の記述が残っていないか、検証のスキルが開発ガイドに載っているか、`docs/` の文書がどこかからリンクされているかも確かめる
- Lint（Rust）：`cargo fmt --check` と `cargo clippy -- -D warnings`（`src-tauri/` で実行）
- Lint（Python）：`uvx ruff@0.17.3 check` と `uvx ruff@0.17.3 format --check`（`spikes/` は対象外）
- CI：`.github/workflows/ci.yml`。push と pull request で、上のテストと Lint を流す。ジョブは web（lint、Vitest、build）、e2e、rust、python に分かれて並列に動く。e2e と rust は macOS、OS に左右されない web と python は ubuntu で流す。web はいつも流れ、ほかの3つは `changes` ジョブ（dorny/paths-filter）が変わったファイルを見て流すかを決める。e2e と rust は main への push でだけ流す。PR ではランナーの空きを待たず、同じ検査を push 前のフックで手元で流す
- リリース：(1) `npm run version:set -- <版>` で `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` とロックファイルのバージョンをそろえる (2) `CHANGELOG.md` に `## [<版>] - <日付>` の項を書く (3) コミットして `main` に入れる (4) `git tag v<版>` を push する。`.github/workflows/release.yml` が、タグとバージョンと CHANGELOG の項を確かめてから `.app` を `Kura-<版>-arm64.zip` にし、CHANGELOG の項を説明にした GitHub Release を作る。`.app` は署名も公証もしない（`tauri.conf.json` のアドホック署名だけ）
- モデルのリリース（類似画像検索。アプリのリリースとは別に、モデルを変えたときだけ利用者が行う）：アプリは `ml/model.json` の `url` からモデルをダウンロードし、`sha256` で確かめる。(1) モデルのファイルを `ml/model.json` の `file.name` の名前に写し、`shasum -a 256` が `sha256` と、`stat -f %z` が `size` と合うことを確かめる（SigLIP 2 の元は `onnx-community/siglip2-base-patch16-224-ONNX` の `onnx/vision_model.onnx`。スパイクで取った写しが `spikes/similarity/models/siglip2-b16.onnx` にある） (2) `gh release create models-1 --target main --latest=false --title "類似画像検索のモデル（models-1）" --notes "Kura の類似画像検索が使うモデルです。アプリが自動でダウンロードします。ライセンスは添えたファイルを見てください。" <モデルのファイル> ml/models-1/*.txt` で、モデルとライセンスの写し（`ml/models-1/`）を同じ Release に置く。`--latest=false` を外すと、アプリの最新の Release の印がこちらに移る (3) `curl -sIL <url> | grep -i '^content-length'` が `size` と合うことを確かめる。モデルを差し替えるときは、置いたファイルを上書きせず、新しいタグ（`models-2`）に置いて `ml/model.json` の `url`、`sha256`、`size` を直す。中身が変わるなら `model` の名前も変える（計算し直しの合図になる）
- ポーズのモデル（`ml/model.json` の `kind` が `pose` の観点）は GitHub Release に置かない（再配布してよいと判断できなかった。`docs/adr/0020-download-models-on-demand.md`）。アプリが OpenMMLab の公式の配布先から zip を取り、`archive.member` の `.onnx` を取り出して置く。zip を差し替えるときは、Release の操作はなく、`ml/model.json` の該当する `files` の項目だけを直す：(1) 新しい zip の URL を `url` に書く (2) zip の `shasum -a 256` と `stat -f %z` を `archive.sha256` と `archive.size` に書く (3) `unzip -l <zip>` で中の `.onnx` のパスを `archive.member` に書く (4) `unzip -p <zip> <member> | shasum -a 256` と `unzip -p <zip> <member> | wc -c` を `sha256` と `size` に書き、`name` を新しいモデルの名前にする (5) `model` の名前を変える（計算し直しの合図になる）。設定の確認に出る大きさ（`model_size`）は zip の大きさの合計で数える

## 設計上の決まり

- ライブラリ（画像ファイルと `.kura/`）に書き込むのは Rust だけにする。Python は画像を読んで特徴量を返すだけで、ファイルも DB も変更しない。
- 画像ファイルは削除しない。削除操作ではアプリ内のゴミ箱（`.kura/` 配下）に移す。完全に消すのは、利用者がゴミ箱を空にしたときだけ。
- 画像の元ファイルの中身は変更しない。反転・回転・グレースケールは表示上の状態として DB に保存する。
- ファイルの移動や名前変更は、途中で失敗しても画像が失われない手順で行う。DB とファイルの不整合は検出できるようにする（NFR-06）。手順は「予定を `pending_ops` に記録 → 上書きしない rename → DB 更新」の3段階（`docs/requirements.md` の4章）。
- 外部への通信は、URL からの取り込みと、初回のモデルのダウンロードだけにする（NFR-08）。
- Rust 本体では println! を使わず、ログはログ用のクレートで出す。
- spikes/ は参考用で、本体から import しない。

## 画面の決まり

- 色・文字サイズ・余白は `src/styles/tokens.css` の CSS 変数だけを使う。値を直接書かない。
- 白・黒・グレー以外の色、グラデーション、影、絵文字アイコンは使わない。例外は、エラー・警告・完了・お知らせを示す4色（`docs/design.md` の「状態の表示」）と、画像から計算した色（代表色の塗りつぶし、主要な8色の見本。`docs/design.md` の「画像の中身の色」）だけ。詳細は `docs/design.md` の「使わないもの」。
- 画面を変えたら、Tauri のコマンドをモックに差し替えた開発サーバーを Playwright で開き、スクリーンショットで見た目を確認する。

## テストとデータの扱い

- 本物の資料フォルダには絶対に触れない。読み取りもしない。
- 開発とテストには、`scripts/` のスクリプトで生成したダミー画像のライブラリを使う。
- 画像ファイルをリポジトリにコミットしない。テスト用の画像も、テストの中で生成する。
  - 例外は `docs/images/` のスクリーンショットだけ。README、ユーザーガイド、紹介ページに載せる。中身は、商用利用できる見本の写真（Unsplash）をモックの画面に出して `npm run docs:screenshots` で撮ったもの。本物の資料を写さない。見本の写真そのものもコミットしない。1枚 300KB 以下を目安にする
- Rust のファイル操作は、テストを先に書いてから実装する。失敗時の動き（移動の途中で失敗した場合など）もテストする。

## 検証のスキル

- Rust のコマンド、取り込み、DB、ファイル操作を変えたら、`.claude/skills/verify-kura/` の手順で実アプリを隔離して起動し、操作して確かめる。モックの画面は Rust を通らない
- `fileops.rs` の移動の手順、`library.rs` の `connect` と `apply_op`、`pending_ops` の扱いを変えたら、`.claude/skills/verify-crash-safe-move/check.sh` を流す。`DRIFT` が出たら、その SKILL.md の手順でモデルを合わせ直す
- `src/board/saveQueue.ts` か、BoardApp の保存のキューの使い方を変えたら、`.claude/skills/verify-board-save/check.sh` を流す

## 作業の進め方

- 1つの作業は、FR-xxx の ID 1つか、関連する数個の ID の単位にする。
- コミットメッセージや PR の説明には、対応した ID を書く。
- フェーズの順番は `docs/requirements.md` の「開発フェーズと優先度」に従う。

## 決まりと、それを守る仕組み

過去に直した間違いと、それが2度起きないようにしている仕組み。守る仕組みが「なし（判断）」の決まりは、エージェントが読んで守るしかない。同じ指摘を2度受けたら、検査か作りで守れないかを先に考え、この表に足す。

| 決まり | 守る仕組み |
| --- | --- |
| 色・文字サイズ・余白は `tokens.css` の変数だけを使う | `scripts/check-tokens.mjs`（`npm run lint`、CI の web） |
| `docs/design.md` のトークンの表と `tokens.css` をそろえる | `scripts/check-docs.mjs`（同上） |
| Tauri のコマンドを `main.rs`、`src/mocks/ipc.ts`、画面の `invoke` でそろえる | `scripts/check-docs.mjs`。モックだけが古いと e2e は通ってしまう |
| CLAUDE.md と README.md に書く `npm run` のコマンドは `package.json` にある | `scripts/check-docs.mjs` |
| バージョンを `package.json`、`Cargo.toml`、`tauri.conf.json` とロックファイルでそろえる | `scripts/check-docs.mjs` と `release.yml`（タグ、版、CHANGELOG の項） |
| 利用者向けの文書に書くモデルの大きさは `ml/model.json` と合わせる | `scripts/check-docs.mjs`（「ポーズのモデル」はポーズの観点、ほかは全体の大きさ） |
| フェーズを閉じたら、その作業文書、README の「まだできないこと」、未決事項の時期を今の状態に直す | 9章の見出しに「（完了：<版>）」を付けると `scripts/check-docs.mjs` が古い記述を探す |
| 検証のスキルを足したら CLAUDE.md と `docs/development.md` に載せる。役目を終えた文書は消す | `scripts/check-docs.mjs`（`verify-*` の名前、`docs/` の文書がリンクされているか） |
| 整形をそろえる | lefthook（コミットするファイル）と CI の `prettier --check`、`cargo fmt --check`、ruff |
| 画像を動かす途中で落ちても画像を失わない | 作り（`pending_ops` の3段階）、`fileops` のテスト、`verify-crash-safe-move` の TLA+ と `DRIFT` |
| ボードの編集を失わず、未保存を「保存済み」と示さない | `saveQueue.test.ts`、`saveQueue.property.test.ts`、`verify-board-save` の TLA+ と `DRIFT`。テストの検出力は `npm run test:mutation` と `test:mutation:known`（手で流す） |
| DB の移行（`library.rs` の `MIGRATIONS`）は末尾に足すだけで、既存の版を書き換えない | `library.rs` のテスト（既存の版の SQL の SHA-256 を固定して比べる） |
| 開発版が本物のライブラリのアプリのデータを使わない | 作り（開発版は `debug/` のアプリのデータ）。手で本物のライブラリを開いたときは、移行の前に `kura.db` の写しを残す |
| 3a で計算した特徴量の値を変えない | `ml/tests` の値の比較（構図のエッジの合計は CPU の差を許す） |
| 見た目を変えない変更で、画面が変わっていない | `npm run screenshots:compare`（手で流す） |
| Rust のコマンド、DB、ファイル操作の変更は実アプリで確かめる | なし（判断）。`verify-kura` の手順 |
| 未決事項は実装で決めずに質問し、決まったら `docs/requirements.md` と `GLOSSARY.md` に、データや互換性に関わる判断なら理由を `docs/adr/` に書き戻す。操作と表示の判断は ADR にしない | なし（判断） |
| 本物の資料フォルダに触れない。画像をリポジトリにコミットしない | なし（判断） |
| 画面の動きや文言を変えたら `docs/user-guide.md` も直す。リリースの前に、README の「できること」と紹介ページを CHANGELOG の項と照らす | なし（判断）。ユーザーガイドの「」の文言がコードにあるかを照らす検査は、main の過去250コミットで食い違いを1件も見つけなかったので入れていない |
