import { openItem } from './stage'

/** The Downloads page (⌘⇧J, Window > Downloads, "Show all" in the bubble): one tab for the whole app, whichever Bot's window it is asked from. */
export const openDownloadsPage = (botId: string): void => openItem({ kind: 'downloads', ref: 'all', botId, title: 'Downloads' })
