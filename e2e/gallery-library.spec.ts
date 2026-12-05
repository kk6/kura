import { expect, test } from './fixtures'
import { openGallery, switchLibrary, thumb, type TauriWindow } from './gallery-helpers'

test('起動時に前回のライブラリが見つからなければ、選択画面にその旨と最近使った一覧を出す', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')

  const screen = page.getByRole('main', { name: 'ライブラリ選択' })
  await expect(screen.getByRole('alert')).toHaveText(
    'エラー：ライブラリが見つかりません（/Volumes/外付けSSD/参考資料）',
  )
  await expect(screen.getByRole('button', { name: /^参考資料 / })).toBeVisible()
  await expect(screen.getByRole('button', { name: /Kura ライブラリ/ })).toBeVisible()
  expect(errors).toEqual([])

  await page.screenshot({ path: 'test-results/library-select.png' })
})

test('見つからないライブラリを一覧から開いても、選択画面のまま見つからないと出す', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /^参考資料 / }).click()
  await expect(page.getByRole('alert')).toContainText('見つかりません')
  await expect(page.getByRole('banner')).toHaveCount(0)
})

test('見つからないライブラリだけに「一覧から外す」を出し、押すと確認なしで一覧から消える', async ({ page }) => {
  await page.goto('/')
  const screen = page.getByRole('main', { name: 'ライブラリ選択' })
  await expect(screen.getByRole('button', { name: /^参考資料 .*見つかりません/ })).toBeVisible()
  await expect(screen.getByRole('button', { name: /一覧から外す/ })).toHaveCount(1)
  await page.screenshot({ path: 'test-results/library-forget.png' })

  await screen.getByRole('button', { name: '参考資料を一覧から外す' }).click()

  await expect(screen.getByRole('button', { name: /^参考資料 / })).toHaveCount(0)
  await expect(screen.getByRole('button', { name: /Kura ライブラリ/ })).toBeVisible()
  await expect(screen.getByRole('dialog')).toHaveCount(0)
})

test('最近使ったライブラリに種類を出し、.clip のライブラリでは取り込みの文言を変えて Google 画像検索を出さない', async ({
  page,
}) => {
  await page.goto('/')
  const screen = page.getByRole('main', { name: 'ライブラリ選択' })
  await expect(screen.getByRole('button', { name: /^Kura ライブラリ 画像のライブラリ / })).toBeVisible()
  await expect(screen.getByRole('button', { name: /^CLIP 作業 \.clip のライブラリ / })).toBeVisible()

  await screen.getByRole('button', { name: /^CLIP 作業 / }).click()
  const library = page.getByRole('combobox', { name: 'ライブラリ' })
  await expect(library.locator('option:checked')).toHaveText('CLIP 作業（.clip）')
  await expect(library.locator('option', { hasText: 'Kura ライブラリ' })).toHaveText('Kura ライブラリ')
  await expect(page.getByRole('button', { name: 'ファイルを取り込む' })).toBeVisible()
  await expect(page.getByRole('button', { name: '画像を取り込む' })).toHaveCount(0)
  await page.locator('.list__thumb').first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Finderで表示' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Google 画像検索で探す' })).toHaveCount(0)
})

test('ライブラリを新しく作るとギャラリー画面を出す', async ({ page }) => {
  const created: string[] = []
  page.on('console', (m) => m.text().startsWith('create_library:') && created.push(m.text()))
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: '作るライブラリの種類' })).toHaveValue('image')
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  expect(created).toEqual(['create_library: image'])
})

test('種類に .clip を選んで作ると、.clip のライブラリを作る', async ({ page }) => {
  const created: string[] = []
  page.on('console', (m) => m.text().startsWith('create_library:') && created.push(m.text()))
  await page.goto('/')
  await page.getByRole('combobox', { name: '作るライブラリの種類' }).selectOption('.clip のライブラリ')
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  expect(created).toEqual(['create_library: clip'])
  await expect(page.getByRole('banner').getByRole('button', { name: 'アイデアボード' })).toHaveCount(0)
})

test('種類に動画を選んで作ると、動画のライブラリを作り、ボードの入口を出さない', async ({ page }) => {
  const created: string[] = []
  page.on('console', (m) => m.text().startsWith('create_library:') && created.push(m.text()))
  await page.goto('/')
  await page.getByRole('combobox', { name: '作るライブラリの種類' }).selectOption('動画のライブラリ')
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  expect(created).toEqual(['create_library: video'])
  await expect(page.getByRole('banner').getByRole('button', { name: 'アイデアボード' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'ファイルを取り込む' })).toBeVisible()
  await expect(page.getByRole('main', { name: '画像の一覧' })).toContainText('動画がありません')
})

test('動画のライブラリでは、詳細パネルと拡大表示で元のファイルを動画として出す', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('mock.kind', 'video'))
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await page.locator('.list__thumb').first().click()
  const detail = page.getByRole('complementary', { name: '詳細' })
  const preview = detail.locator('video')
  await expect(preview).toHaveAttribute('src', /_未分類\/ref_\d+\.jpg$/)
  await expect(preview).toHaveAttribute('controls', '')
  await expect(detail.locator('img')).toHaveCount(0)

  await page.locator('.list__thumb').first().dblclick()
  const zoom = page.getByRole('region', { name: '拡大表示' })
  await expect(zoom.locator('video')).toHaveAttribute('src', /ref_\d+\.jpg$/)
  await expect(zoom.locator('img')).toHaveCount(0)
  const next = await zoom.getByRole('button', { name: '次の画像' }).boundingBox()
  const area = await zoom.boundingBox()
  expect(next!.height).toBeLessThan(area!.height / 2)
})

test('直下に .clip がある作業フォルダから .clip のライブラリを作るときは、枚数を見せて確かめる', async ({ page }) => {
  const logs: string[] = []
  page.on('console', (m) => /^(create_library|dialog):/.test(m.text()) && logs.push(m.text()))
  await page.addInitScript(() => sessionStorage.setItem('mock.looseClips', '3'))
  await page.goto('/')
  await page.getByRole('combobox', { name: '作るライブラリの種類' }).selectOption('.clip のライブラリ')
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect.poll(() => logs).toHaveLength(1)
  expect(logs[0]).toContain('直下にある .clip 3件を _未分類 フォルダへ移します')
  expect(logs[0]).toContain('「最近使ったファイル」')
  await expect(page.getByRole('main', { name: 'ライブラリ選択' })).toBeVisible()

  await page.evaluate(() => sessionStorage.setItem('mock.answer', '移して作る'))
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  expect(logs.slice(2)).toEqual(['create_library: clip'])
})

test('.clip のライブラリでは、詳細パネルから既定のアプリで開ける', async ({ page }) => {
  const opened: string[] = []
  page.on('console', (m) => m.text().startsWith('open_in_app:') && opened.push(m.text()))
  await page.addInitScript(() => sessionStorage.setItem('mock.kind', 'clip'))
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await page.locator('.list__thumb').first().click()
  await page
    .getByRole('complementary', { name: '詳細' })
    .getByRole('button', { name: 'CLIP STUDIO PAINTで開く' })
    .click()
  await expect.poll(() => opened).toEqual([expect.stringMatching(/^open_in_app: \d+$/)])
})

test('画像のライブラリでは、既定のアプリで開くボタンを出さない', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await page.locator('.list__thumb').first().click()
  const detail = page.getByRole('complementary', { name: '詳細' })
  await expect(detail.getByRole('button', { name: 'Finderで表示' })).toBeVisible()
  await expect(detail.getByRole('button', { name: 'CLIP STUDIO PAINTで開く' })).toHaveCount(0)
})

test('画像のライブラリを作ると、アイデアボードの入口を出す', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新しいライブラリを作る' }).click()
  await expect(page.getByRole('banner').getByRole('button', { name: 'アイデアボード' })).toBeVisible()
})

test('一覧からライブラリを開くとギャラリー画面の枠が表示される', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()

  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'サイドバー' })).toBeVisible()
  await expect(page.getByRole('main', { name: '画像の一覧' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: '詳細' })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  expect(errors).toEqual([])

  await page.screenshot({ path: 'test-results/gallery.png' })
})

test('Tauri のコマンドがモックに差し替わっている', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'ライブラリ選択' })).toBeVisible()
  const message = await page.evaluate(() => {
    const tauri = (window as unknown as TauriWindow).__TAURI_INTERNALS__
    return tauri.invoke('no_such_command').catch((e: unknown) => String(e))
  })
  expect(message).toContain('モックが未定義のコマンド: no_such_command')
})

test('ライブラリを切り替えると選択画面に戻り、入力中のメモを保存し、最近使った一覧から開き直せる', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  await thumb(page, 2).click()
  const memo = page.getByRole('complementary', { name: '詳細' }).getByRole('textbox', { name: 'メモ' })
  await memo.fill('切り替える前に書いたメモ')

  await thumb(page, 2).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'カテゴリを変える…' }).click()
  await switchLibrary(page)
  await expect(page.getByRole('dialog', { name: '1枚の画像のカテゴリを変える' })).toBeVisible()
  await page.keyboard.press('Escape')
  await memo.click()

  await memo.fill('失敗するメモ')
  await switchLibrary(page)
  await expect(page.getByRole('contentinfo')).toContainText('メモを保存できないため、ライブラリを切り替えられません')
  await expect(page.getByRole('complementary', { name: '詳細' })).toContainText('エラー：メモを保存できません')
  await memo.fill('切り替える前に書いたメモ')

  await switchLibrary(page)
  const screen = page.getByRole('main', { name: 'ライブラリ選択' })
  await expect(screen.getByRole('button', { name: '新しいライブラリを作る' })).toBeVisible()
  await expect(screen.getByRole('button', { name: /Kura ライブラリ/ })).toBeVisible()
  await expect(screen.getByRole('alert')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/library-switch.png' })

  await screen.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(page.getByRole('contentinfo')).toContainText('差分を反映')
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  await thumb(page, 2).click()
  await expect(memo).toHaveValue('切り替える前に書いたメモ')
  expect(errors).toEqual([])
})

test('差分検出の途中ではライブラリを切り替えず、その理由をダイアログで出す', async ({ page }) => {
  const dialogs: string[] = []
  page.on('console', (m) => m.text().startsWith('dialog: ') && dialogs.push(m.text()))
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(page.getByRole('banner').getByRole('status')).toBeVisible()

  await switchLibrary(page)
  await expect.poll(() => dialogs).toEqual([expect.stringContaining('終わってから、もう一度選んでください')])
  await expect(page.getByRole('contentinfo')).toContainText('差分を反映')
  await expect(page.getByRole('banner')).toBeVisible()
})
