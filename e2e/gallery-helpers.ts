import type { TauriWindow } from './board-helpers'
import { expect } from './fixtures'

export type { TauriWindow }

export async function openGallery(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /Kura ライブラリ/ }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('差分を反映')
}

export const switchLibrary = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    (window as unknown as TauriWindow).__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: 'switch-library',
      payload: null,
    }),
  )

export const thumbs = (page: import('@playwright/test').Page) =>
  page.getByRole('main', { name: '画像の一覧' }).getByRole('img')

export const columnCount = (page: import('@playwright/test').Page) =>
  thumbs(page).evaluateAll((imgs) => new Set(imgs.map((i) => (i as HTMLElement).style.transform.split(',')[0])).size)

export const thumb = (page: import('@playwright/test').Page, n: number) =>
  thumbs(page).and(page.getByAltText(`ref_${String(n).padStart(5, '0')}.jpg`, { exact: true }))

export const selectedNames = (page: import('@playwright/test').Page) =>
  page.locator('.list__thumb--selected').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('alt')).sort())

export const settingsKind = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('navigation', { name: '設定の種類' }).getByRole('button', { name, exact: true }).click()
