/** A Bot's downloads (main/botDownloads.ts): what the owner is asked, and the short list the Bot may read back. Pure, so it is unit-tested. */
import { t } from './i18n'
export interface BotDownload { name: string; path: string; size: number; host: string; at: number }
export const MAX_BOT_DOWNLOADS = 20
/** What a download may write without having said how big it is. One that says so may be any size the disk has room for: the owner reads the size before answering. */
export const MAX_BOT_DOWNLOAD_BYTES = 1024 ** 3
/** Downloads waiting on the owner's answer at once; more are refused so a page cannot stack prompts. */
export const MAX_PENDING_PROMPTS = 2

/** Newest first, at most MAX_BOT_DOWNLOADS. */
export const addBotDownload = (list: readonly BotDownload[], e: BotDownload): BotDownload[] => [e, ...list].slice(0, MAX_BOT_DOWNLOADS)

/** Counts what is really written: a download that passes the size the owner was told (or the cap, when it was told none), or that nearly fills the disk, is cancelled. `stopped` hears why. */
export const capBotDownload = (item: { on(ev: 'updated', cb: () => void): unknown; getReceivedBytes(): number; cancel(): void }, total: number, hasRoom: () => boolean, stopped: (why: 'size' | 'disk') => void): void => {
  const max = Math.max(MAX_BOT_DOWNLOAD_BYTES, total)
  let over = false
  item.on('updated', () => {
    if (over) return
    const why = item.getReceivedBytes() > max ? 'size' : hasRoom() ? undefined : 'disk'
    if (why) { over = true; stopped(why); item.cancel() }
  })
}

const size = (n: number): string => (n <= 0 ? t('size unknown') : n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`)

/** The owner's question: file name, the site that offers it, and how big. */
export const botDownloadPrompt = (name: string, host: string, total: number): { message: string; detail: string } => ({
  message: t('Let a Bot save "{name}"?', { name }),
  detail: t('{host} offers this file ({size}). It is saved in the Bot downloads folder, not in your Downloads, and is not opened.', { host: host || t('A page'), size: size(total) }),
})
