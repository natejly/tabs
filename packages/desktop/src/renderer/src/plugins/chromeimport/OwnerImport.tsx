import type { OwnerCounts, OwnerLoginInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { notifyError } from '../../context'
import { removeImported } from '../../lib/bookmarks'
import { askConfirm } from '../../ui'
import { t } from '../../../../shared/i18n'

export type OwnerState = OwnerCounts & { importedAt: number }

/**
 * What the owner has imported into Boathouse's own browser, and how to take it back out (desktop main keeps it; passwords never reach here, only site and username).
 * The Settings Browser section and the first-run card both read it; the import itself runs in ChromeImportSheet.
 */
export function useOwnerData() {
  const api = window.desktop.chromeOwner
  const [status, setStatus] = useState<OwnerState | null>(null)
  const [logins, setLogins] = useState<OwnerLoginInfo[]>([])
  const reload = useCallback(() => {
    void api?.status().then(setStatus).catch(() => {})
    void api?.passwords.list().then(setLogins).catch(() => {})
  }, [api])
  useEffect(() => { reload() }, [reload])
  const removeAll = async (): Promise<boolean> => {
    if (!api || !await askConfirm({ title: t('Remove imported Chrome data?'), body: t('Removes the imported cookies from Tabs, and the saved passwords, bookmarks and history. The browser they came from is not touched.'), confirmLabel: t('Remove'), danger: true })) return false
    await api.removeAll(); await removeImported().catch(notifyError); reload(); return true
  }
  const clearHistory = async () => {
    if (!api || !await askConfirm({ title: t('Clear browsing history?'), body: 'Removes every visited page, imported or browsed here. Bookmarks stay.', confirmLabel: t('Clear'), danger: true })) return
    await api.clearHistory(); reload()
  }
  const removeLogin = async (l: OwnerLoginInfo) => {
    if (!api || !await askConfirm({ title: t('Remove saved password?'), body: `${l.username || 'No username'} on ${l.host}`, confirmLabel: t('Remove'), danger: true })) return
    await api.passwords.remove(l.id); reload()
  }
  return { available: !!api, status, logins, reload, removeAll, clearHistory, removeLogin, imported: (status?.importedAt ?? 0) > 0 }
}
