# ADR-0037: 動画のサムネイルは AVFoundation で取り出し、ffmpeg を同梱しない

## Date

2026-12-05

## Context (Why)

動画のライブラリ（FR-807）では、動画からサムネイルにするコマを取り出す必要がある。image クレートは動画を読めない。Kura は macOS だけのアプリで、画面の再生は WKWebView が受け持つ。WKWebView は macOS のメディアの仕組みで動画を再生する。

ffmpeg で作った見本で確かめたところ、AVFoundation は H.264、HEVC（`hvc1`）、ProRes、AV1、MPEG-4 Part 2 からコマを取り出せた。VP9 と `hev1` で書かれた HEVC は取り出せなかった。WKWebView は VP9 を再生でき、`hev1` の HEVC は再生できなかった（要件定義書の5.8）。

## Intent (What)

- 動画のサムネイルにするコマは、macOS の AVFoundation（`AVAssetImageGenerator`）で取り出す
- ffmpeg は同梱しない
- AVFoundation が取り出せない動画は、エラーにして登録しない

## Alternatives Considered

- **ffmpeg を同梱する**：VP9 などのサムネイルも作れる。しかし、配布物が数十 MB 大きくなり、LGPL の表記と、ffmpeg の更新を追う手間が増える。Homebrew の ffmpeg は GPL の機能を含み、30を超える共有ライブラリに頼るので、そのままは同梱できない。サムネイルを作れても、再生は WKWebView に頼るので、扱える形式はあまり増えない。そのため却下した
- **取り出せない動画を、仮の絵で登録する**：一覧にサムネイルのない資料が混ざり、再生できるかは開くまで分からないので却下した

## Consequences

- Rust から AVFoundation を呼ぶ。Objective-C のクレート（objc2 の AVFoundation の束）を足す
- 扱える形式は macOS の版で変わる。新しい macOS が対応したコーデックは、Kura を変えずに取り込めるようになる
- VP9 の動画は、WKWebView では再生できても取り込めない。必要になったら、この判断を見直す
