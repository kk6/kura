# Kura

イラスト制作用の参考画像を、ローカルで取り込み・整理・検索し、作画中に参照するための個人用 macOS デスクトップアプリ（Tauri 2、React、Rust、SQLite、Python の別プロセスのワーカー）。

## 文書

- `docs/requirements.md`：何をするか（FR-xxx、NFR-xx）。未決事項に関わる判断は実装で決めずに質問する。決まったら書き戻す
- `docs/adr/`：データの保全、互換性、外部への通信、戻しにくい設計の判断と理由。書き方は `docs/adr/README.md`
- `GLOSSARY.md`：文書と画面の文言で使う言葉と、使わない言い方
- `docs/design.md`：画面に手を入れる前に読む
- `docs/user-guide.md`：画面の動きや文言を変えたら合わせて直す
- `docs/procedures.md`：コマンド、リリース、モデルの差し替え、計測の手順

操作と表示（キー、選び方、並べ方、文言、配置）は、利用者が変えたいと言ったらそれが決定になる。過去の ADR や requirements.md を理由に引き止めない。実装と requirements.md、user-guide.md を直し、ADR は書かない。古い ADR がその操作を決めていたら消す。

## 検査で守れない決まり

- 本物の資料フォルダ（`~/Pictures/References/` など）には読み取りも含めて触れない。開発とテストは `npm run dev-library` で作ったダミーのライブラリで行う
- 画像の元ファイルの中身は変えない。反転・回転・グレースケールは表示の状態として DB に持つ
- 画面を変えたら `npm run dev:mock` を Playwright で開き、スクリーンショットで見た目を確かめる
- Rust のコマンド、取り込み、DB、ファイル操作を変えたら、`verify-kura` で実アプリを隔離して起動して確かめる。push 前のフックが `verify-crash-safe-move` と `verify-board-save` のモデルとのずれ（`DRIFT`）を出したら、その SKILL.md の手順で合わせ直す
- コミットと PR の説明に、対応した FR-xxx を書く。フェーズの順番は requirements.md の「開発フェーズと優先度」に従う
- 同じ指摘を2度受けたら、文章を足す前に、検査（`scripts/check-*.mjs`、clippy、ruff、テスト）で守れないかを考える
