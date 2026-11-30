import { test as base } from '@playwright/test'

export * from '@playwright/test'

export const test = base.extend({
  page: async ({ page }, run) => {
    const shoot = page.screenshot.bind(page)
    page.screenshot = (options) => shoot({ animations: 'disabled', ...options })
    await run(page)
  },
})
