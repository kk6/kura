import { expect, test } from './fixtures'
import { columnCount, openGallery, selectedNames, settingsKind, thumb } from './gallery-helpers'

test('設定でカテゴリの移動の確認を戻し、管理情報をエクスポートする', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const item = (name: string) =>
    sidebar.getByRole('list', { name: 'カテゴリ' }).locator('.sidebar__item--category').getByText(name, { exact: true })
  const heading = sidebar.getByRole('heading', { name: 'カテゴリ' })
  const moveDialog = page.getByRole('dialog', { name: 'カテゴリを移す' })
  const settings = page.getByRole('region', { name: '設定' })
  const confirm = settings.getByRole('switch', { name: 'サイドバーでカテゴリを移すときに確認する' })

  await page.getByRole('button', { name: '設定' }).click()
  await expect(confirm).toBeChecked()
  await confirm.uncheck()
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)

  await openGallery(page)
  await item('座り').dragTo(heading)
  await expect(moveDialog).toHaveCount(0)
  await expect(item('座り')).toBeVisible()

  await page.getByRole('button', { name: '設定' }).click()
  await expect(confirm).not.toBeChecked()
  await confirm.check()
  await settingsKind(page, 'バックアップ')
  await settings.getByRole('button', { name: '管理情報をエクスポート…' }).click()
  await expect(settings).toContainText('完了：/Users/me/Documents/Kura ライブラリ-')
  await page.screenshot({ path: 'test-results/settings.png' })
  await page.keyboard.press('Escape')

  await item('振り返り').dragTo(heading)
  await expect(moveDialog).toBeVisible()
  expect(errors).toEqual([])
})

test('検索・選択・拡大表示・タグ付け・ゴミ箱・設定をキーボードだけで行える（NFR-12）', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  const detail = page.getByRole('complementary', { name: '詳細' })
  const zoom = page.getByRole('region', { name: '拡大表示' })
  const search = page.getByRole('combobox', { name: '検索' })

  await page.keyboard.press('Meta+f')
  await expect(search).toBeFocused()
  await page.keyboard.type('ref_0000 ')
  await page.keyboard.press('ArrowRight')
  expect(await selectedNames(page)).toEqual([])
  await page.keyboard.press('Escape')
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())

  await page.evaluate(() =>
    window.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() === 'f') (window as unknown as { shiftF: boolean }).shiftF = e.defaultPrevented
    }),
  )
  await page.keyboard.press('Meta+Shift+f')
  expect(await page.evaluate(() => (window as unknown as { shiftF?: boolean }).shiftF)).toBe(false)
  await expect(search).not.toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(detail.getByRole('heading')).toHaveText('ref_00001.jpg')
  await page.keyboard.press('ArrowRight')
  await expect(detail.getByRole('heading')).toHaveText('ref_00002.jpg')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowDown')
  await expect(detail.getByRole('heading')).not.toHaveText('ref_00001.jpg')
  expect(await selectedNames(page)).toHaveLength(1)
  await page.keyboard.press('ArrowUp')
  await expect(detail.getByRole('heading')).toHaveText('ref_00001.jpg')

  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown')
  await expect(page.locator('.list__thumb--selected')).toBeInViewport()

  await page.keyboard.press('ArrowRight')
  const name = await detail.getByRole('heading').textContent()
  await page.keyboard.press(' ')
  await expect(zoom.getByRole('img')).toHaveAccessibleName(name!)
  await page.keyboard.press(' ')
  await expect(zoom).toHaveCount(0)

  await page.keyboard.press('t')
  const tagInput = detail.getByRole('combobox', { name: 'タグ' })
  await expect(tagInput).toBeFocused()
  await expect(tagInput).toHaveValue('')
  await page.keyboard.type('手元')
  await page.keyboard.press('Enter')
  await expect(
    detail.getByRole('list', { name: '付いているタグ' }).getByRole('listitem').filter({ hasText: '手元' }),
  ).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())

  await page.keyboard.press('Meta+a')
  await expect(detail.getByRole('heading')).toHaveText('2000枚を選んでいます')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowRight')
  await expect(detail.getByRole('heading')).toHaveText('ref_00001.jpg')
  await page.keyboard.press('Meta+Backspace')
  await expect(page.getByRole('contentinfo')).toContainText('完了：ゴミ箱へ移した 1枚')
  await expect(thumb(page, 1)).toHaveCount(0)

  await page.keyboard.press('Meta+,')
  await expect(page.getByRole('region', { name: '設定' })).toBeVisible()
  expect(errors).toEqual([])
})

test('UIのリニューアルで足した、ライブラリのメニュー、一覧の上の帯、詳細パネルの開閉、選択の印、Finder で開く操作', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const finder: string[] = []
  page.on('console', (m) => m.text().startsWith('finder: ') && finder.push(m.text()))
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  const detail = page.getByRole('complementary', { name: '詳細' })

  const toolbar = page.locator('.gallery__toolbar')
  await expect(toolbar.getByRole('heading')).toHaveText('すべての画像')
  await page
    .getByRole('navigation', { name: 'サイドバー' })
    .getByRole('button', { name: /未分類/ })
    .click()
  await expect(toolbar.getByRole('heading')).toHaveText('未分類')
  await expect(toolbar).toContainText('500枚')
  await page
    .getByRole('navigation', { name: 'サイドバー' })
    .getByRole('button', { name: /すべての画像/ })
    .click()

  await thumb(page, 1).click()
  await thumb(page, 2).click({ modifiers: ['Meta'] })
  await expect(page.locator('.list__check')).toHaveCount(2)
  await expect(page.getByRole('contentinfo')).toContainText('2枚を選択')

  await thumb(page, 1).click()
  await detail.getByRole('button', { name: 'Finderで表示' }).click()
  await page.getByRole('button', { name: /ライブラリの場所/ }).click()
  await expect.poll(() => finder).toEqual(['finder: 1', 'finder: root'])

  await detail.getByRole('button', { name: '詳細パネルを閉じる' }).click()
  await expect(detail).toHaveCount(0)
  await thumb(page, 2).click()
  await expect(detail).toHaveCount(0)
  await page.getByRole('button', { name: '詳細パネルを開く' }).click()
  await expect(detail.getByRole('heading')).toHaveText('ref_00002.jpg')
  await page.keyboard.press('Meta+i')
  await expect(detail).toHaveCount(0)
  await page.keyboard.press('Meta+i')
  await expect(detail).toBeVisible()
  await expect.poll(() => columnCount(page)).toBe(4)
  await detail.getByRole('heading').hover()
  await page.screenshot({ path: 'test-results/renewal.png' })

  const library = page.getByRole('combobox', { name: 'ライブラリ' })
  await expect(library.locator('option:checked')).toHaveText('Kura ライブラリ')
  await library.selectOption({ label: '参考資料' })
  const screen = page.getByRole('main', { name: 'ライブラリ選択' })
  await expect(screen.getByRole('alert')).toBeVisible()
  await screen.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(page.getByRole('contentinfo')).toContainText('差分を反映')
  await library.selectOption({ label: 'ほかのライブラリを開く…' })
  await expect(screen.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('設定はサイドバーに種類を並べ、選んだ種類のページを出す。Escape・歯車・「ギャラリーに戻る」で選択を保ったまま一覧に戻る', async ({
  page,
}) => {
  await openGallery(page)
  await page.locator('.list__thumb').nth(2).click()
  const status = page.getByRole('contentinfo')
  await expect(status).toContainText('1枚を選択')
  const settings = page.getByRole('region', { name: '設定' })
  const kinds = page.getByRole('navigation', { name: '設定の種類' })
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const title = settings.getByRole('heading', { level: 2 })

  await page.keyboard.press('Meta+,')
  await expect(title).toHaveText('一般')
  await expect(kinds.getByRole('listitem')).toHaveText([
    '一般',
    'タグ',
    'アイデアボード',
    '類似画像検索',
    '元URL',
    'バックアップ',
  ])
  await expect(kinds.getByRole('button', { name: '一般' })).toHaveAttribute('aria-current', 'true')
  await expect(sidebar).toHaveCount(0)
  await expect(page.locator('.gallery__main')).toHaveAttribute('inert', '')
  await expect(settings.getByRole('switch', { name: 'サイドバーでカテゴリを移すときに確認する' })).toBeVisible()
  await page.keyboard.press('Meta+a')
  await expect(status).toContainText('1枚を選択')

  for (const [kind, file] of [
    ['一般', 'general'],
    ['タグ', 'tags-page'],
    ['アイデアボード', 'board'],
    ['類似画像検索', 'similarity'],
    ['元URL', 'source'],
    ['バックアップ', 'backup'],
  ]) {
    await settingsKind(page, kind)
    await expect(title).toHaveText(kind)
    await page.screenshot({ path: `test-results/settings-${file}.png` })
  }

  await settingsKind(page, 'アイデアボード')
  const board = settings.getByRole('switch', { name: 'アイデアボードを使う' })
  await expect(board).toBeChecked()
  await board.click()
  await expect(board).not.toBeChecked()
  await expect(page.getByRole('banner').getByRole('button', { name: 'アイデアボード' })).toHaveCount(0)
  await board.click()
  await expect(board).toBeChecked()

  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(sidebar).toBeVisible()
  await expect(page.locator('.gallery__main')).not.toHaveAttribute('inert')
  await expect(status).toContainText('1枚を選択')

  const gear = page.getByRole('button', { name: '設定' })
  await gear.click()
  await expect(gear).toHaveAttribute('aria-pressed', 'true')
  await expect(title).toHaveText('一般')
  await gear.click()
  await expect(settings).toHaveCount(0)
  await expect(gear).toHaveAttribute('aria-pressed', 'false')

  await gear.click()
  await kinds.getByRole('button', { name: 'ギャラリーに戻る' }).click()
  await expect(settings).toHaveCount(0)
  await expect(status).toContainText('1枚を選択')
})
