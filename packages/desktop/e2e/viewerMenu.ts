import type { Locator, Page } from '@playwright/test'

/** Open the viewer's overflow menu inside `scope`, with the keyboard-reachable button; items are portaled to body. */
export const openViewerMenu = async (scope: Locator) => { await scope.getByRole('button', { name: 'Viewer options' }).click() }
/** Click one overflow menu item (view switch, History, Edit source, Download, ...). */
export async function viewerMenu(page: Page, scope: Locator, name: string) {
  await openViewerMenu(scope)
  await page.getByRole('menuitem', { name, exact: true }).click()
}
