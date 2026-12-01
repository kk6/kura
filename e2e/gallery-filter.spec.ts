import { expect, test } from './fixtures'
import { openGallery, thumb, selectedNames, type TauriWindow } from './gallery-helpers'

test('サイドバーのカテゴリとタグを押し、検索バーに入れると絞り込み、件数は子カテゴリを含めて数える', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const status = page.getByRole('contentinfo')
  const categories = sidebar.getByRole('list', { name: 'カテゴリ' })
  const row = (name: string) =>
    categories.locator('.sidebar__item').filter({ has: page.getByRole('button', { name, exact: true }) })

  await expect(row('ポーズ').locator('.sidebar__count')).toHaveText('900')
  await expect(row('座り').locator('.sidebar__count')).toHaveText('300')

  await categories.getByRole('button', { name: 'ポーズ', exact: true }).click()
  await expect(status).toContainText('900 / 2000枚')
  await expect(row('ポーズ')).toHaveClass(/sidebar__item--selected/)

  await sidebar.getByRole('button', { name: /^未分類/ }).click()
  await expect(status).toContainText('500 / 2000枚')

  await sidebar.getByRole('button', { name: /^すべての画像/ }).click()
  await expect(status).toContainText('2000枚')
  await expect(status).not.toContainText('/ 2000枚')

  const tags = sidebar.getByRole('list', { name: 'タグ' })
  await tags.getByRole('button', { name: /^あおり/ }).click()
  await tags.getByRole('button', { name: /^座り/ }).click({ modifiers: ['Meta'] })
  await expect(tags.getByRole('button', { name: /^あおり/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(status).toContainText('134 / 2000枚')
  await sidebar.getByRole('button', { name: 'OR' }).click()
  await expect(status).toContainText('929 / 2000枚')
  await page.screenshot({ path: 'test-results/filter-tags.png' })

  await sidebar.getByRole('button', { name: 'AND' }).click()
  await tags.getByRole('button', { name: /^座り/ }).click()
  await page.keyboard.press('Escape')
  await expect(status).not.toContainText('/ 2000枚')

  const search = page.getByRole('combobox', { name: '検索' })
  await search.fill('REF_0001')
  await expect(status).toContainText('10 / 2000枚')
  await search.fill('肩の線')
  await expect(status).toContainText('1 / 2000枚')
  await search.fill('')
  expect(errors).toEqual([])
})

test('サイドバーのタグは押すたびに選ぶ・外すが切り替わり、Shift で範囲を選び、Escape・⌘A・余白はタグに効く', async ({
  page,
}) => {
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const tags = sidebar.getByRole('list', { name: 'タグ' })
  await sidebar.getByRole('button', { name: 'OR' }).click()
  const tag = (name: string) => tags.getByRole('button', { name: new RegExp(`^${name}`) })
  const pressed = () =>
    tags
      .getByRole('button')
      .evaluateAll((bs) =>
        bs
          .filter((b) => b.getAttribute('aria-pressed') === 'true')
          .map((b) => b.querySelector('.sidebar__name')?.textContent),
      )

  await tag('あおり').click()
  await tag('振り返り').click()
  expect(await pressed()).toEqual(['あおり', '振り返り'])
  await expect(tags.locator('.sidebar__name')).toHaveText(['あおり', '振り返り', '座り'])
  await tag('あおり').click()
  expect(await pressed()).toEqual(['振り返り'])
  await tag('あおり').click({ modifiers: ['Meta'] })
  expect(await pressed()).toEqual(['あおり', '振り返り'])
  await tag('振り返り').click({ modifiers: ['Meta'] })
  expect(await pressed()).toEqual(['あおり'])
  await tag('あおり').click()
  expect(await pressed()).toEqual([])
  await tag('振り返り').click({ modifiers: ['Shift'] })
  expect(await pressed()).toEqual(['あおり', '座り', '振り返り'])
  await tag('座り').click()
  await tag('あおり').click()
  await tag('振り返り').click()
  expect(await pressed()).toEqual([])

  await thumb(page, 1).click()
  await tag('座り').click()
  await page.keyboard.press('Escape')
  expect(await pressed()).toEqual([])
  expect(await selectedNames(page)).toEqual(['ref_00001.jpg'])

  await tag('座り').click()
  await page.keyboard.press('Meta+a')
  expect(await pressed()).toEqual(['あおり', '座り', '振り返り'])
  expect(await selectedNames(page)).toEqual(['ref_00001.jpg'])

  const box = (await sidebar.boundingBox())!
  const location = (await sidebar.getByRole('button', { name: /ライブラリの場所/ }).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, location.y - 10)
  expect(await pressed()).toEqual([])
})

test('見えなくなった画像の選択は絞り込みで外し、タグを外すと件数と絞り込みに反映する', async ({ page }) => {
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const status = page.getByRole('contentinfo')
  const detail = page.getByRole('complementary', { name: '詳細' })
  const aori = sidebar.getByRole('list', { name: 'タグ' }).getByRole('button', { name: /^あおり/ })

  await expect(aori.locator('.sidebar__count')).toHaveText('664')
  await aori.click()
  await expect(status).toContainText('664 / 2000枚')
  await thumb(page, 1).click()
  await detail.getByRole('button', { name: 'あおり を外す' }).click()
  await expect(aori.locator('.sidebar__count')).toHaveText('663')
  await expect(status).toContainText('663 / 2000枚')

  await thumb(page, 15).click()
  await expect(detail.getByRole('heading')).toHaveText('ref_00015.jpg')
  await sidebar.getByRole('list', { name: 'カテゴリ' }).getByRole('button', { name: 'ポーズ', exact: true }).click()
  await expect(detail).toContainText('画像を選ぶと、ここに詳細が出ます')
})

test('2万枚でも、タグ・カテゴリ・文字の絞り込みの結果が0.5秒以内に出る（NFR-02）', async ({ page }) => {
  await page.goto('/?images=20000')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  const status = page.getByRole('contentinfo')
  await expect(status).toContainText('20000枚')

  const measure = (act: string) =>
    page.evaluate(async (act) => {
      const bar = document.querySelector('footer')!
      const before = bar.textContent
      const start = performance.now()
      if (act.startsWith('search:')) {
        const input = document.querySelector<HTMLInputElement>('input[type=search]')!
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        set.call(input, act.slice(7))
        input.dispatchEvent(new Event('input', { bubbles: true }))
      } else {
        Array.from(document.querySelectorAll<HTMLButtonElement>('nav button'))
          .find((b) => b.textContent!.startsWith(act))!
          .click()
      }
      while (bar.textContent === before) await new Promise((r) => requestAnimationFrame(r))
      await new Promise((r) => requestAnimationFrame(r))
      return performance.now() - start
    }, act)

  const times = {
    tag: await measure('あおり'),
    category: await measure('ポーズ'),
    text: await measure('search:ref_1'),
    clear: await measure('すべての画像'),
  }
  console.log('NFR-02 絞り込みの時間（ms）', times)
  for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(500)
})

test('サイドバーのボタンで設定の「タグ」を開き、名前で絞り込み、名前を変え、統合すると両方が付いていた画像も1つのタグになり、削除すると全部から外れる', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  await page.getByRole('combobox', { name: '並べ替え' }).selectOption({ label: 'ファイル名' })
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const sideTags = sidebar.getByRole('list', { name: 'タグ' })
  const detail = page.getByRole('complementary', { name: '詳細' })
  const status = page.getByRole('contentinfo')

  await thumb(page, 1).click()
  await expect(detail.locator('.tag')).toHaveText(['あおり', '座り'])
  await sideTags.getByRole('button', { name: /^座り/ }).click()
  await expect(status).toContainText('399 / 2000枚')

  await sidebar.getByRole('button', { name: 'タグを管理する' }).click()
  const dialog = page.getByRole('region', { name: '設定' })
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('タグ')
  const rows = dialog.getByRole('list', { name: 'タグ' }).locator('.tags__name')
  await expect(rows).toHaveText(['あおり', '座り', '振り返り'])

  const search = dialog.getByRole('searchbox', { name: 'タグを名前で絞り込む' })
  await search.fill('振')
  await expect(rows).toHaveText(['振り返り'])
  await search.fill('なし')
  await expect(dialog).toContainText('「なし」を名前に含むタグはありません')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(rows).toHaveText(['あおり', '座り', '振り返り'])
  await expect(dialog.getByRole('listitem').filter({ hasText: 'あおり' })).toContainText('664枚')

  await page.screenshot({ path: 'test-results/settings-tags.png' })

  await dialog.getByRole('button', { name: '「振り返り」の名前を変える' }).click()
  const input = dialog.getByRole('textbox', { name: '「振り返り」の新しい名前' })
  await input.fill('あおり')
  await input.press('Enter')
  await expect(dialog).toContainText('エラー：同じ名前のタグがあります（あおり）')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await page.screenshot({ path: 'test-results/settings-tags-rename-error.png' })
  await input.press('Escape')
  await expect(input).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '「振り返り」の名前を変える' }).click()
  await input.fill('振り向き')
  await input.press('Enter')
  await expect(rows).toHaveText(['あおり', '座り', '振り向き'])

  await dialog.getByRole('button', { name: '「あおり」を統合する' }).click()
  await dialog.getByRole('combobox', { name: '統合先' }).selectOption({ label: '座り' })
  await expect(dialog).toContainText('「あおり」の 664枚に「座り」を付け、「あおり」を削除します')
  await page.screenshot({ path: 'test-results/settings-tags-merge.png' })
  await dialog.getByRole('button', { name: '統合する', exact: true }).click()
  await expect(rows).toHaveText(['座り', '振り向き'])
  await expect(dialog.getByRole('listitem').filter({ hasText: '座り' })).toContainText('929枚')

  await dialog.getByRole('button', { name: '「振り向き」を削除する' }).click()
  await expect(dialog).toContainText('「振り向き」を 284枚から外して削除します')
  await dialog.getByRole('button', { name: '削除する', exact: true }).click()
  await expect(rows).toHaveText(['座り'])

  await page.getByRole('navigation', { name: '設定の種類' }).getByRole('button', { name: 'ギャラリーに戻る' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(sideTags.locator('.sidebar__name')).toHaveText(['座り'])
  await expect(status).toContainText('929 / 2000枚')
  await expect(detail.locator('.tag')).toHaveText(['座り'])
  expect(errors).toEqual([])
})

test('検索バーに入れると名前の合うカテゴリとタグを候補に出し、選ぶとそれで絞り込む', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openGallery(page)
  const search = page.getByRole('combobox', { name: '検索' })
  const options = page.getByRole('listbox', { name: '絞り込みの候補' }).getByRole('option')
  const status = page.getByRole('contentinfo')
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })

  await search.fill('座り')
  await expect(options).toHaveText(['カテゴリポーズ / 座り', 'タグ座り'])
  await expect(status).toContainText('699 / 2000枚')
  await page.screenshot({ path: 'test-results/search-candidates.png' })

  await search.press('ArrowDown')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await search.press('Enter')
  await expect(search).toHaveValue('')
  await expect(status).toContainText('300 / 2000枚')
  await expect(
    sidebar.getByRole('list', { name: 'カテゴリ' }).getByRole('button', { name: '座り', exact: true }),
  ).toHaveAttribute('aria-current', 'true')

  await search.fill('座り')
  await expect(options).toHaveText(['タグ座り'])
  await options.first().click()
  await expect(sidebar.getByRole('list', { name: 'タグ' }).getByRole('button', { name: /^座り/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(status).toContainText('0 / 2000枚')
  await expect(page.getByRole('main', { name: '画像の一覧' })).toHaveText('条件に合う画像がありません')

  await search.fill('り')
  await expect(options).toHaveText(['カテゴリポーズ / 振り返り', 'タグあおり', 'タグ振り返り'])
  await search.press('Tab')
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  await search.press('Tab')
  await search.press('Shift+Tab')
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  await expect(search).toBeFocused()
  for (let i = 0; i < 2; i++) await search.press('Tab')
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true')
  // 次の部品へ移る。どの部品かは macOS の「キーボードナビゲーション」の設定で変わる（オフだとボタンを飛ばす）ので、検索欄を離れたことだけを見る
  await search.press('Tab')
  await expect(search).not.toBeFocused()

  await expect(search).toHaveAttribute('autocorrect', 'off')
  await expect(search).toHaveAttribute('autocapitalize', 'off')

  await search.fill('ref_0001')
  await expect(options).toHaveCount(0)
  await search.press('Escape')
  await expect(search).toHaveValue('')
  expect(errors).toEqual([])
})

test('サイドバーのタグ一覧を閉じても選んでいるタグは残し、閉じた状態は開き直しても残る', async ({ page }) => {
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const tags = sidebar.getByRole('list', { name: 'タグ' }).getByRole('button')
  const toggle = sidebar.getByRole('button', { name: 'タグ', exact: true })

  await tags.filter({ hasText: '座り' }).click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(tags).toHaveText([/座り/])
  await page.screenshot({ path: 'test-results/tags-collapsed.png' })

  await page.reload()
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(tags).toHaveCount(0)
  await toggle.click()
  await expect(tags).toHaveCount(3)
})

test('「カテゴリ」の見出しのスイッチで子カテゴリを含めないと、一覧と件数が直下の画像だけになり、開き直しても残る', async ({
  page,
}) => {
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const status = page.getByRole('contentinfo')
  const categories = sidebar.getByRole('list', { name: 'カテゴリ' })
  const row = (name: string) =>
    categories.locator('.sidebar__item').filter({ has: page.getByRole('button', { name, exact: true }) })
  const toggle = sidebar.getByRole('switch', { name: '子カテゴリの画像を含める' })

  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await categories.getByRole('button', { name: 'ポーズ', exact: true }).click()
  await expect(status).toContainText('900 / 2000枚')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(status).toContainText('300 / 2000枚')
  await expect(row('ポーズ').locator('.sidebar__count')).toHaveText('300')
  await expect(row('座り').locator('.sidebar__count')).toHaveText('300')
  await page.screenshot({ path: 'test-results/filter-category-children.png' })

  await page.reload()
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(row('ポーズ').locator('.sidebar__count')).toHaveText('300')
  await categories.getByRole('button', { name: 'ポーズ', exact: true }).click()
  await expect(status).toContainText('300 / 2000枚')

  await toggle.click()
  await expect(status).toContainText('900 / 2000枚')
  await expect(row('ポーズ').locator('.sidebar__count')).toHaveText('900')
})

test('⌥ を押しながら押したタグとカテゴリを除き、取り消し線で示し、選んだ条件と組み合わせ、除いた結果にまとめてタグを付けられる', async ({
  page,
}) => {
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const status = page.getByRole('contentinfo')
  const tags = sidebar.getByRole('list', { name: 'タグ' })
  const categories = sidebar.getByRole('list', { name: 'カテゴリ' })
  const aori = tags.getByRole('button', { name: /^あおり/ })
  const count = async (tag: string) =>
    Number(
      await tags
        .getByRole('button', { name: new RegExp(`^${tag}`) })
        .locator('.sidebar__count')
        .textContent(),
    )
  const aoriCount = await count('あおり')

  await aori.click({ modifiers: ['Alt'] })
  await expect(aori).toHaveAccessibleName(/（除く）$/)
  await expect(aori).toHaveAttribute('aria-pressed', 'false')
  await expect(aori.locator('.sidebar__name')).toHaveCSS('text-decoration-line', 'line-through')
  await expect(status).toContainText(`${2000 - aoriCount} / 2000枚`)

  await aori.click({ modifiers: ['Alt'] })
  await expect(aori).not.toHaveAccessibleName(/（除く）/)
  await expect(status).not.toContainText('/ 2000枚')

  const shown = async () => Number((await status.textContent())!.match(/(\d+) \/ 2000枚/)![1])
  await tags.getByRole('button', { name: /^座り/ }).click()
  await expect(status).toContainText('/ 2000枚')
  const sitting = await shown()
  await aori.click()
  await expect(status).not.toContainText(`${sitting} / 2000枚`)
  const both = await shown()
  await aori.click({ modifiers: ['Alt'] })
  await expect(aori).toHaveAttribute('aria-pressed', 'false')
  await expect(status).toContainText(`${sitting - both} / 2000枚`)
  await aori.click()
  await expect(aori).toHaveAttribute('aria-pressed', 'true')
  await expect(aori).not.toHaveAccessibleName(/（除く）/)

  await aori.click({ modifiers: ['Alt'] })
  await page.keyboard.press('Escape')
  await expect(aori).not.toHaveAccessibleName(/（除く）/)
  await expect(status).not.toContainText('/ 2000枚')

  const pose = categories.getByRole('button', { name: 'ポーズ', exact: true })
  await pose.click({ modifiers: ['Alt'] })
  await expect(categories.getByRole('button', { name: 'ポーズ（除く）' })).toHaveCSS(
    'text-decoration-line',
    'line-through',
  )
  await expect(status).toContainText('1100 / 2000枚')
  await page.screenshot({ path: 'test-results/filter-exclude.png' })

  await aori.click({ modifiers: ['Alt'] })
  await expect(status).not.toContainText('1100 / 2000枚')
  const visible = await shown()
  await page.locator('.list__thumb').first().click()
  await page.keyboard.press('Meta+a')
  const detail = page.getByRole('complementary', { name: '詳細' })
  await expect(detail.getByRole('heading')).toHaveText(`${visible}枚を選んでいます`)
  const tagInput = detail.getByRole('combobox', { name: 'タグ' })
  await tagInput.fill('除いた残り')
  await tagInput.press('Enter')
  await expect(tags.getByRole('button', { name: /^除いた残り/ }).locator('.sidebar__count')).toHaveText(String(visible))
})

test('除いたタグとカテゴリはグレーで示し、選んだもの・何もしていないものと見分けられる（FR-517）', async ({ page }) => {
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const tags = sidebar.getByRole('list', { name: 'タグ' })
  const categories = sidebar.getByRole('list', { name: 'カテゴリ' })

  await tags.getByRole('button', { name: /^あおり/ }).click({ modifiers: ['Alt'] })
  await tags.getByRole('button', { name: /^座り/ }).click()
  await categories.getByRole('button', { name: 'ポーズ', exact: true }).click({ modifiers: ['Alt'] })
  await categories.getByRole('button', { name: '背景', exact: true }).click()

  const excluded = tags.getByRole('button', { name: /^あおり.*（除く）$/ })
  await expect(excluded).toHaveCSS('background-color', 'rgb(236, 236, 233)')
  await expect(excluded.locator('.sidebar__name')).toHaveCSS('color', 'rgb(106, 106, 100)')
  await expect(tags.getByRole('button', { name: /^振り返り/ })).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(tags.getByRole('button', { name: /^座り/ })).toHaveCSS('background-color', 'rgb(28, 28, 26)')
  await expect(categories.getByRole('button', { name: 'ポーズ（除く）' })).toHaveCSS('color', 'rgb(106, 106, 100)')
  await expect(categories.getByRole('button', { name: '座り', exact: true })).toHaveCSS('color', 'rgb(28, 28, 26)')
  await sidebar.screenshot({ path: 'test-results/filter-exclude-gray.png' })
})

test('サイドバーのタグ一覧を名前で絞り込み、選んだタグと除いたタグは残す（FR-518）', async ({ page }) => {
  await openGallery(page)
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const tags = sidebar.getByRole('list', { name: 'タグ' })
  const search = sidebar.getByRole('searchbox', { name: 'タグを名前で絞り込む' })

  await page.evaluate(async () => {
    const { invoke } = (window as unknown as TauriWindow).__TAURI_INTERNALS__
    for (let i = 0; i < 2000; i++) await invoke('add_tag', { ids: [], name: `Pose-${i}` })
    await invoke('add_tag', { ids: [], name: 'ポーズ立ち' })
  })
  await sidebar.getByRole('button', { name: '差分を確認' }).click()
  await expect(tags.getByRole('listitem')).toHaveCount(2004)

  await tags.getByRole('button', { name: /^座り/ }).click()
  await tags.getByRole('button', { name: /^あおり/ }).click({ modifiers: ['Alt'] })

  await search.fill('pOSE-199')
  await expect(tags.getByRole('listitem')).toHaveCount(13)
  await expect(tags.getByRole('button', { name: /^Pose-1999/ })).toBeVisible()
  await expect(tags.getByRole('button', { name: /^座り/ })).toBeVisible()
  await sidebar.screenshot({ path: 'test-results/sidebar-tag-search.png' })

  await search.fill('ポーズ'.normalize('NFD'))
  await expect(tags.getByRole('listitem')).toHaveCount(3)
  await expect(tags.getByRole('button', { name: /^ポーズ立ち/ })).toBeVisible()

  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(tags.getByRole('listitem')).toHaveCount(2004)
  await expect(tags.getByRole('button', { name: /^座り/ })).toHaveAttribute('aria-pressed', 'true')

  await search.fill('pose')
  await sidebar.getByRole('button', { name: 'タグ', exact: true }).click()
  await expect(search).toBeHidden()
})
