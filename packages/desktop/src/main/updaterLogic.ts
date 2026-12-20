import type { DesktopUpdateStatus, UpdateChannel } from '@boathouse/protocol'

/** electron-updater settings for a track. Nightly follows GitHub prereleases (feed beta-mac.yml); setting a channel turns allowDowngrade on, so a nightly can move to a lower-numbered prerelease. Stable never sets a channel. */
export const channelOptions = (c: UpdateChannel): { allowPrerelease: boolean; channel?: string } => (c === 'nightly' ? { allowPrerelease: true, channel: 'beta' } : { allowPrerelease: false })

/** The legacy env switch still works when the setting is left alone. */
export const channelFrom = (setting: unknown, env: string | undefined): UpdateChannel => (setting === 'nightly' || (setting !== 'stable' && env === 'beta') ? 'nightly' : 'stable')

/** A prerelease build ("1.4.0-beta.2") on the Stable track: stable only catches up when it ships a newer version. */
export const onWrongTrack = (version: string, channel: UpdateChannel): boolean => channel === 'stable' && /-/.test(version)

export interface Dialog { message: string; detail?: string; buttons: string[]; /** Index of the button that is the default (Enter). */ def: number; /** What each button does, in order. */ actions: ('none' | 'download' | 'install' | 'later' | 'open-releases' | 'retry')[] }
export const RELEASES = 'https://github.com/natejly/tabs/releases'

/** The native dialog for a finished or running check, one per outcome: up to date, available, downloading, ready, manual update needed, failure. Idle and checking have none. */
export function dialogFor(s: DesktopUpdateStatus): Dialog | undefined {
  const where = s.channel === 'nightly' ? 'the Nightly track' : 'the Stable track'
  switch (s.phase) {
    case 'up-to-date': return { message: `Tabs ${s.version} is up to date.`, detail: `You are on ${where}.`, buttons: ['OK'], def: 0, actions: ['none'] }
    case 'available': return { message: `Tabs ${s.next ?? ''} is available.`.replace('  ', ' '), detail: `You have ${s.version}. It downloads in the background and installs when you restart.`, buttons: ['Download', 'Later'], def: 0, actions: ['download', 'later'] }
    case 'downloading': return { message: `Downloading Tabs ${s.next ?? 'update'}…`, detail: `${s.percent !== undefined ? `${Math.round(s.percent)}% done. ` : ''}Tabs asks to restart when it is ready.`, buttons: ['OK'], def: 0, actions: ['none'] }
    case 'ready': return { message: `Tabs ${s.next ?? ''} is ready to install.`.replace('  ', ' '), detail: 'Restart to finish. Bots that are working stop and pick up again after the restart.', buttons: ['Restart', 'Later'], def: 0, actions: ['install', 'later'] }
    case 'manual': return {
      message: 'This copy of Tabs cannot update itself.',
      detail: s.manual === 'unpackaged' ? 'It is a development build. Build or install a new copy to update.' : s.manual === 'track' ? `You are on a prerelease build and ${where} has nothing newer yet. Switch to the Nightly track in Settings > About, or wait for the next stable release.` : 'No update feed is set up for this copy. Download the latest build from the releases page and install it over this one.',
      buttons: ['Open downloads', 'Cancel'], def: 0, actions: ['open-releases', 'none'] }
    case 'error': return { message: 'Tabs could not check for updates.', detail: s.error ?? 'Something went wrong.', buttons: ['OK', 'Try again'], def: 0, actions: ['none', 'retry'] }
    default: return undefined
  }
}

/** Folds an electron-updater event into the status. `ev` is the event name; `info` carries version, percent or message. */
export function reduce(s: DesktopUpdateStatus, ev: string, info?: { version?: string; percent?: number; message?: string }, now = Date.now()): DesktopUpdateStatus {
  const { next: _n, percent: _p, error: _e, manual: _m, ...base } = s
  switch (ev) {
    case 'checking-for-update': return { ...base, phase: 'checking' }
    case 'update-available': return { ...base, phase: 'available', next: info?.version, checkedAt: now }
    case 'update-not-available': return { ...base, phase: 'up-to-date', checkedAt: now }
    case 'download-progress': return { ...base, phase: 'downloading', next: s.next, percent: info?.percent ?? 0 }
    case 'update-downloaded': return { ...base, phase: 'ready', next: info?.version ?? s.next, checkedAt: now }
    case 'error': return { ...base, phase: 'error', error: (info?.message ?? 'Unknown error').split('\n')[0]!.slice(0, 300), checkedAt: now }
    default: return s
  }
}
