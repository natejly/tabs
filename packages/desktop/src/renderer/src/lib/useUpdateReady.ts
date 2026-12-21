import { useApp } from '../context'
import { remoteBehind, summarize, useDesktopUpdate, useProviderUpdates, useRemoteServers, type Summary } from './updates'

/** What is ready to update (Tabs, the coding CLIs, the remote servers). `show` is true while any is: the Settings button's badge dot and the banner at the top of Settings read it. */
export function useUpdateReady(): Summary {
  const { settings } = useApp()
  const remote = useRemoteServers(settings?.plugins?.sshenv?.enabled === true)
  return summarize(useDesktopUpdate(), useProviderUpdates().state, remoteBehind(remote.state))
}
