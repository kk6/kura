# ADR-0016: 類似画像検索の内容の観点に SigLIP 2 を使い、全件比較で検索する

## Date

2026-11-15

## Context (Why)

類似画像検索（5.6）の「内容」の観点は、画像埋め込みモデルのベクトルを比べる。モデルは次の基準で選んだ。

- 写真の「似ている」が、目で見て納得できること
- 2万枚の計算時間と、同梱するもの・ダウンロードするものの大きさが許せること
- 画像どうしの質が同程度なら、日本語の文章を扱えるモデルを選ぶ。文章での検索（FR-607）と自動のタグ付け（FR-609）で、計算し直さずに済むため

スパイク（[`spikes/similarity/`](https://github.com/kk6/kura/tree/3ac2b5490799b746cf8394110b8b750a1e18e32b/spikes/similarity)）で、見本の写真88枚を使って比べた。

## Intent (What)

- 内容の埋め込みモデルは SigLIP 2（`google/siglip2-base-patch16-224`、Apache-2.0）の画像側にする
- 類似度は、特徴量のある全画像と比べる（全件比較）。結果は2秒以内に出す（NFR-03）

## Constraints

- NFR-03：類似画像検索の結果を2秒以内に出す
- NFR-08：モデルは初回にダウンロードする（[ADR-0020](0020-download-models-on-demand.md)）

## Alternatives Considered

- **CLIP（ViT-B/32）**：画像どうしの並びの質は SigLIP 2 と同程度に見えた。文章は英語だけなので、日本語の文章を扱える SigLIP 2 を選んだ
- **DINOv2（small、base）**：上位に、色や明るさの似た別の被写体が混ざった。文章を扱えない
- **jina-clip-v2、DINOv3**：ライセンス（CC BY-NC 4.0、独自のライセンス）で候補から外した
- **ベクトル検索に sqlite-vec を使う**：全件比較で2万枚が約60〜70ms だった。2秒（NFR-03）を超えたときだけ検討する

## Consequences

- 計算は CLIP の約2.2倍かかる。サムネイル1枚で推論が約24ms（1スレッドでは約48ms）
- 計測の結果は [`spikes/similarity/README.md`](https://github.com/kk6/kura/tree/3ac2b5490799b746cf8394110b8b750a1e18e32b/spikes/similarity/README.md) にある
