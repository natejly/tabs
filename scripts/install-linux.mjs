// Pure helpers for install-local on Linux (unit-tested): where the app goes, its launcher entry, and whether Chromium's sandbox can start there.
import { resolve } from 'node:path'

export const linuxPaths = (home) => ({
  dest: resolve(home, '.local/opt/Tabs'),
  exe: resolve(home, '.local/opt/Tabs/tabs'),
  prev: resolve(home, '.local/opt/Tabs.prev'), // the one kept backup
  desktop: resolve(home, '.local/share/applications/tabs.desktop'),
  icon: (px) => resolve(home, `.local/share/icons/hicolor/${px}x${px}/apps/tabs.png`),
})
export const ICON_SIZES = [16, 32, 64, 128, 256, 512]
export const APPARMOR_FILE = '/etc/apparmor.d/tabs-local'

// Exec is quoted (a home path may hold spaces); %U hands boathouse:// links to the running app. StartupWMClass is what Electron sets from the package name, so the dock groups the window under this entry.
export const desktopEntry = (exe) => `[Desktop Entry]
Type=Application
Name=Tabs
Comment=Everything is a tab
Exec="${exe.replace(/(["\\`$])/g, '\\$1')}" %U
Icon=tabs
Terminal=false
Categories=Office;Utility;
StartupWMClass=boathouse-desktop
MimeType=x-scheme-handler/boathouse;x-scheme-handler/grokbot-clone;
`

/** The checkout itself, from `git worktree list --porcelain` (it comes first): the installed app asks this folder for updates, and a session's worktree does not last. */
export const mainCheckout = (list) => list.split('\n')[0].replace(/^worktree /, '')

/**
 * `systemd-run` arguments that start the installed app under the user's systemd, as the launcher does, with none of this shell's variables. A plain child stays in the control group of
 * whatever ran the install: when that ends (a coding session, an ssh login), systemd stops the app's helper processes and the app dies with them.
 * KillMode=process: a coding session's supervisor goes on when the app quits.
 */
export const launchArgs = (exe, env = process.env) => [
  '--user', '--quiet', '--collect', '--slice=app.slice', '--property=KillMode=process',
  ...['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY'].filter((k) => env[k]).map((k) => `--setenv=${k}=${env[k]}`), '--', exe,
]

// Ubuntu 23.10+ denies unprivileged user namespaces to unconfined programs; a profile that grants `userns` to this one binary is how Chrome, VS Code and Slack run there.
export const apparmorProfile = (exe) => `abi <abi/4.0>,
include <tunables/global>

profile tabs-local "${exe}" flags=(unconfined) {
  userns,
  include if exists <local/tabs-local>
}
`

/**
 * Can Chromium's sandbox start for `exe`? Yes with a root-owned setuid chrome-sandbox beside it, or when user namespaces are open to it:
 * not restricted by AppArmor, or restricted with a loaded profile file naming this path. `s` holds what the caller read from disk.
 */
export function sandboxReady(exe, s) {
  if (s.helperUid === 0 && (s.helperMode & 0o4000) !== 0) return true
  if (s.usernsClone === '0') return false
  if (s.apparmorRestrict !== '1') return true
  return typeof s.profile === 'string' && s.profile.includes(`"${exe}"`) && /^\s*userns,/m.test(s.profile)
}

export const sandboxFix = (exe, profileSrc) => [
  `sudo install -m 644 "${profileSrc}" ${APPARMOR_FILE}`,
  `sudo apparmor_parser -r ${APPARMOR_FILE}`,
]
