/**
 * Where sign-ins, keys and cookies live under a home folder: one list for the computer helper (daemon/src/deny.ts) and the coding sessions (the claude-code plugin's secretpaths.ts).
 * Home-relative and `/`-separated. Linux and macOS names sit side by side: one that does not exist on a computer is never hit there.
 * Add a new place here, not on one side. No entry may sit inside another (secretPaths.test.ts).
 */

/** The same app's folder on Linux and on macOS. */
const appData = (...names: string[]): string[] => names.flatMap((n) => [`.config/${n}`, `Library/Application Support/${n}`])

/** Tabs' own browser profile (web sign-ins, cookies): the pinned name, then the names other and earlier builds used. The `@` ones hold it one level down, in `desktop`. */
export const APP_PROFILES: readonly string[] = appData('Boathouse', 'Tabs', 'boathouse-desktop', '@boathouse', '@grokbot', 'grokbot', 'Grok Bot')

/** Refused on both sides: the file or folder itself and everything under it. */
export const HOME_SECRETS: readonly string[] = [
  // Tabs' own data, the file that says which folder holds it (dataroot.ts), signing key and browser profile
  '.boathouse', '.boathouse-folder.json', '.grokbot-clone', '.grokbot', '.boathouse-signing', ...APP_PROFILES,
  // keys, cloud and package sign-ins
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.pki', '.netrc', '.vault-token', '.password-store', '.local/share/keyrings', 'Library/Keychains',
  '.config/gcloud', '.config/gh', '.config/op', '.git-credentials', '.npmrc', '.pypirc', '.cargo/credentials.toml', '.supabase', '.local/share/com.vercel.cli', 'Library/Application Support/com.vercel.cli',
  ...appData('glab-cli', 'tea', '1Password'),
  // the coding tools' sign-ins (Claude Code's folder is under HOME_SECRETS_CODING_ONLY)
  '.claude.json', '.codex', '.cursor', '.config/cursor', ...appData('Cursor').map((d) => `${d}/User/globalStorage`), '.grok', '.gemini', '.t3', '.config/opencode', '.local/share/opencode', '.config/github-copilot',
  // browser profiles; the test holds this against BROWSER_SOURCES
  '.config/google-chrome', '.config/google-chrome-beta', '.config/google-chrome-unstable', '.config/chromium', '.config/microsoft-edge', '.config/vivaldi', '.config/opera', '.config/zen', '.zen', '.mozilla', '.config/mozilla',
  'snap/chromium', 'snap/firefox', 'snap/brave', 'snap/opera',
  ...['com.google.Chrome', 'org.chromium.Chromium', 'com.microsoft.Edge', 'com.brave.Browser', 'com.vivaldi.Vivaldi', 'com.opera.Opera', 'org.mozilla.firefox', 'app.zen_browser.zen'].map((id) => `.var/app/${id}`),
  ...appData('BraveSoftware'),
  ...['Google', 'Chromium', 'Microsoft Edge', 'Vivaldi', 'com.operasoftware.Opera', 'Arc', 'net.imput.helium', 'Firefox', 'zen'].map((n) => `Library/Application Support/${n}`),
  'Library/Safari', 'Library/Containers/com.apple.Safari', 'Library/Cookies',
  // mail, messages and contacts; shell history
  ...appData('Slack'), '.thunderbird', 'Library/Mail', 'Library/Messages', 'Library/Application Support/AddressBook', '.zsh_history', '.bash_history',
]

/** Refused to coding sessions only. These folders also hold things a Bot works with (settings, programs, downloaded models), so the helper protects just the sign-in files in them (its own extras in deny.ts). */
export const HOME_SECRETS_CODING_ONLY: readonly string[] = ['.claude', '.docker', '.cache/huggingface', '.terraform.d']
