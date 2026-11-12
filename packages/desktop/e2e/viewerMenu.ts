import type { Locator, Page } from '@playwright/test'

/** Open the viewer header's one Share menu (the viewer's own items first, then the file's actions) inside `scope`; items are portaled to body. */
export const openViewerMenu = async (scope: Locator) => {
  await scope.getByRole('button', { name: /^Share/ }).first().click()
}
/** Click one Share-menu item (Side by side, Download, Rename, ...). */
export async function viewerMenu(page: Page, scope: Locator, name: string) {
  await openViewerMenu(scope)
  await page.getByRole('menuitem', { name, exact: true }).click()
}
