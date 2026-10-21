import { api } from '../../api'
import { runOAuth } from '../../lib/apps'

/** Connect (sign in) for accounts; the OAuth browser and loopback live in the desktop main process. For Google it adds an account, or updates it when the same one signs in again. */
export async function signIn(id: string) {
  await runOAuth({
    listen: () => window.desktop.oauthListen(),
    start: async (redirectUri) => (await api.connectApp(id, { step: 'start', redirectUri })) as { url: string },
    open: (url) => window.desktop.oauthResult(url),
    finish: (code, state) => api.connectApp(id, { step: 'finish', code, state }),
  })
}
