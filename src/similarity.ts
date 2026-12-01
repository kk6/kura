export type Skip = 'missing_models' | 'uncomputed' | 'none' | 'few'
export type Similar = {
  aspects: string[]
  ids: number[]
  scores: number[][]
  uncomputed: number
  skipped: Record<string, Skip>
}

export const SKIP_REASONS: Record<Skip, string> = {
  none: '基準の画像に人物がいません',
  few: '基準の画像は手足が足りません',
  uncomputed: '基準の画像は未計算です',
  missing_models: 'ポーズのモデルを設定から取得してください',
}

export type Weights = Record<string, number>

export const WEIGHT_MAX = 100
export const DEFAULT_WEIGHT = 50

export function fillWeights(aspects: readonly string[], saved: Weights): Weights {
  const w = Object.fromEntries(
    aspects.map((a) => [a, Math.round(Math.min(WEIGHT_MAX, Math.max(0, saved[a] ?? DEFAULT_WEIGHT)))]),
  )
  return aspects.some((a) => w[a] > 0) ? w : Object.fromEntries(aspects.map((a) => [a, DEFAULT_WEIGHT]))
}

export function changeWeight(weights: Weights, aspect: string, value: number): Weights {
  const others = Object.entries(weights).some(([a, v]) => a !== aspect && v > 0)
  return { ...weights, [aspect]: others ? value : Math.max(1, value) }
}

export function rankSimilar(s: Similar & { base: number | null }, weights: Weights): number[] {
  const w = s.aspects.map((a) => weights[a] ?? 0)
  const total = s.ids.map((_, i) => s.scores.reduce((sum, row, k) => sum + row[i] * w[k], 0))
  const order = s.ids.flatMap((id, i) => (id === s.base ? [] : [i]))
  order.sort((a, b) => total[b] - total[a] || s.ids[a] - s.ids[b])
  const ranked = order.map((i) => s.ids[i])
  return s.base === null ? ranked : [s.base, ...ranked]
}

export const ASPECTS: Record<string, { label: string; hint: string }> = {
  content: { label: '写っているもの', hint: '人や物、場面' },
  composition: { label: '明暗と線の配置', hint: '明るい所と暗い所、線の向き' },
  pose: { label: '体の姿勢', hint: '手足や胴の向き' },
}
