import type { Locator } from '@playwright/test'

/** Open the viewer header's one Share menu (a Stage tab's header calls it More) (the viewer's own items first, then the file's actions) inside `scope`; items are portaled to body. */
export const openViewerMenu = async (scope: Locator) => {
  await scope.getByRole('button', { name: /^(Share|More$)/ }).first().click()
}
