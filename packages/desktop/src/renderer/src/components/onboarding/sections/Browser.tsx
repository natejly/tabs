import { ChromeImportSheet } from '../../../plugins/chromeimport/ChromeImportSheet'
import { t } from '../../../../../shared/i18n'
import { createShared } from './shared'
import type { SetupSection } from './types'
import './sections.css'

/** Which browsers can be read, and whether one was already brought in. Nothing is read from a profile until Import is pressed. */
const chrome = createShared(async () => {
  const api = window.desktop?.chromeOwner
  if (!api) return { found: false, imported: false }
  const [sources, status] = await Promise.all([api.sources(), api.status()])
  const profiles = sources.length ? await Promise.all(sources.map((s) => api.profiles(s.id).catch(() => []))) : []
  return { found: profiles.some((p) => p.length > 0), imported: !!status.importedAt }
})

export const browser: SetupSection = {
  id: 'browser',
  order: 20,
  title: () => t('Browser'),
  desc: () => t('Bring your bookmarks and history, and your sign-ins if you choose.'),
  action: () => t('Import'),
  useStatus: () => {
    const { data } = chrome.use()
    // Already imported counts even if the other browser has since gone.
    if (data?.imported) return { done: true, text: t('Imported') }
    return { done: false, hidden: !data?.found }
  },
  Body: ({ onDone }) => (
    <div className="sec-body sec-browser">
      <ChromeImportSheet inline onImported={() => void chrome.refresh()} onClose={onDone} />
    </div>
  ),
}
