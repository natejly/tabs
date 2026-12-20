import type { Locator, Page } from '@playwright/test'

/** The chat the owner is looking at. Since the keep-alive commit 86761a0c1 (2026-12-01) the last 8 visited Bots' chats stay mounted inside `display:none` wrappers (`<div hidden>`), so a page-level `.composer` or `.transcript` matches the hidden ones too and strict mode throws. Hidden chats and a whole chat view parked behind Settings are excluded; a crew's thread and the shown Bot's chat match. */
export const SHOWN_CHAT = '.cs-chat .chat:not([hidden] *)'

/** The shown chat's parts. Use these (or `page.locator(`${SHOWN_CHAT} ...`)` for a one-off) in place of `.composer`, `.transcript`, `.msg`, `.assistant`, `.approval`, getByLabel('Message') and getByPlaceholder(/^Message/). */
export function shownChat(page: Page) {
  const root = page.locator(SHOWN_CHAT)
  return {
    root,
    composer: root.locator('.composer'),
    box: root.locator('.composer textarea'),
    transcript: root.locator('.transcript'),
    column: root.locator('.transcript-col'),
    in: (sel: string): Locator => root.locator(sel),
  }
}
