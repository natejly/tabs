import type { DesktopUpdateStatus, UpdateChannel } from '@boathouse/protocol'
import { t } from '../shared/i18n'

/** electron-updater settings for a track. Nightly follows GitHub prereleases (the feed is latest-mac.yml on both tracks, see docs/shipping.md); setting a channel turns allowDowngrade on, so a nightly can move to a lower-numbered prerelease. Stable never sets a channel. */
export const channelOptions = (c: UpdateChannel): { allowPrerelease: boolean; channel?: string } => (c === 'nightly' ? { allowPrerelease: true, channel: 'beta' } : { allowPrerelease: false })

/** The legacy env switch still works when the setting is left alone. */
export const channelFrom = (setting: unknown, env: string | undefined): UpdateChannel => (setting === 'nightly' || (setting !== 'stable' && env === 'beta') ? 'nightly' : 'stable')

/** A prerelease build ("1.4.0-beta.2") on the Stable track: stable only catches up when it ships a newer version. */
export const onWrongTrack = (version: string, channel: UpdateChannel): boolean => channel === 'stable' && /-/.test(version)

/** A copy that stays open for days must still hear about releases: a quiet check every 6 h, and one on wake from sleep when the last one is that old. */
export const UPDATE_CHECK_MS = 6 * 3_600_000
export const checkDue = (lastAt: number | undefined, now: number, every = UPDATE_CHECK_MS): boolean => lastAt === undefined || now - lastAt >= every

export interface Dialog { message: string; detail?: string; buttons: string[]; /** Index of the button that is the default (Enter). */ def: number; /** What each button does, in order. */ actions: ('none' | 'download' | 'install' | 'later' | 'open-releases' | 'retry')[] }
export const RELEASES = 'https://github.com/natejly/tabs/releases'

/** The native dialog for a finished or running check, one per outcome: up to date, available, downloading, ready, manual update needed, failure. Idle and checking have none. */
export function dialogFor(s: DesktopUpdateStatus): Dialog | undefined {
  const where = s.channel === 'nightly' ? t('the Nightly track') : t('the Stable track')
  const next = s.next ?? ''
  const OK = t('OK')
  switch (s.phase) {
    case 'up-to-date': return { message: t('Tabs {version} is up to date.', { version: s.version }), detail: t('You are on {where}.', { where }), buttons: [OK], def: 0, actions: ['none'] }
    case 'available': return { message: (next ? t('Tabs {next} is available.', { next }) : t('Tabs is available.')), detail: t('You have {version}. It downloads in the background and installs when you restart.', { version: s.version }), buttons: [t('Download'), t('Later')], def: 0, actions: ['download', 'later'] }
    case 'downloading': return { message: t('Downloading Tabs {next}…', { next: s.next ?? t('update') }), detail: `${s.percent !== undefined ? `${t('{percent}% done.', { percent: Math.round(s.percent) })} ` : ''}${t('Tabs asks to restart when it is ready.')}`, buttons: [OK], def: 0, actions: ['none'] }
    case 'ready': return { message: (next ? t('Tabs {next} is ready to install.', { next }) : t('Tabs is ready to install.')), detail: t('Restart to finish. Bots that are working stop and pick up again after the restart.'), buttons: [t('Restart'), t('Later')], def: 0, actions: ['install', 'later'] }
    case 'manual': return s.manual === 'linux' ? {
      message: next ? t('A newer build of Tabs is available.') : t('This copy of Tabs is updated from its source folder.'),
      detail: t('To get it, run this in a terminal: {how}', { how: s.how ?? '' }), buttons: [OK], def: 0, actions: ['none'] } : {
      message: t('This copy of Tabs cannot update itself.'),
      detail: s.manual === 'unpackaged' ? t('It is a development build. Build or install a new copy to update.') : s.manual === 'track' ? t('You are on a prerelease build and {where} has nothing newer yet. Switch to the Nightly track in Settings > About, or wait for the next stable release.', { where }) : t('No update feed is set up for this copy. Download the latest build from the releases page and install it over this one.'),
      buttons: [t('Open downloads'), t('Cancel')], def: 0, actions: ['open-releases', 'none'] }
    case 'error': return { message: t('Tabs could not check for updates.'), detail: s.error ?? t('Something went wrong.'), buttons: [OK, t('Try again')], def: 0, actions: ['none', 'retry'] }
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
