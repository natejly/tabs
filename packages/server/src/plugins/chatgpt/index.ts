import type { PluginManifest } from '../types.js'
import { beginSignIn, cancelSignIn, finishSignIn, publicStatus, readFlag, signOut } from './session.js'

const chatgpt: PluginManifest = {
  id: 'chatgpt',
  name: 'ChatGPT plan',
  icon: 'key',
  version: '1.0.0',
  description: 'Sign in with ChatGPT for text models on your plan',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  status: (ctx) => {
    const s = readFlag(ctx)
    if (s.status === 'connected' && s.sharing) return { state: 'ready' }
    if (s.status === 'reauth_required') return { state: 'needs_connection', hint: 'Sign in again.' }
    if (s.status === 'connected') return { state: 'needs_connection', hint: 'Turn on token sharing in ChatGPT settings.' }
    return { state: 'needs_connection', hint: 'Sign in with ChatGPT.' }
  },
  account: (ctx) => {
    const s = readFlag(ctx)
    return s.email ? { label: s.email } : undefined
  },
  async connect(ctx, input) {
    const done = (s: { identity?: { email?: string } }) => {
      ctx.audit.log('chatgpt_connected', undefined, { email: s.identity?.email })
      return { step: 'done', ...(s.identity?.email ? { email: s.identity.email } : {}) }
    }
    if (input.step === 'start') {
      const r = await beginSignIn(ctx)
      // No browser on this machine (a headless server): the client shows the URL to open on another computer, then sends `paste`.
      return 'url' in r ? { step: 'open_url', url: r.url } : done(r.session)
    }
    if (input.step === 'paste') return done(await finishSignIn(ctx, typeof input.url === 'string' ? input.url : ''))
    if (input.step === 'cancel') { cancelSignIn(ctx); return { step: 'cancelled' } }
    throw new Error('step must be "start", "paste" or "cancel"')
  },
  async disconnect(ctx) { await signOut(ctx) },
  routes: (app, ctx) => {
    app.get('/api/chatgpt', async (c) => c.json(await publicStatus(ctx)))
  },
}
export default chatgpt
