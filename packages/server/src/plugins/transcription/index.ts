import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { PluginManifest } from '../types.js'
import { denyNonOwner } from '../../auth.js'
import { log } from '../../log.js'
import { SlotError, type Transcriber } from '../../slots.js'
import type { Ctx } from '../../ctx.js'
import { TranscriptionError } from './errors.js'
import { clearTempAudio } from './audiofile.js'
import { getOpenAiKey } from './key.js'
import { openAiFor, type Deps } from './transcriber.js'
import { discoverExisting, downloadModel, findBrew, installWhisper, isInstalling, linkModel, localProvision, localStatus, MODELS, removeModel, setModel, unloadNow, whisperTranscriber, type WhisperDeps } from './whisper.js'

export { openAiFor }

/** The chosen transcriber; an owner who never chose and has only an OpenAI key still gets transcripts. */
export function transcriberFor(ctx: Ctx, deps: Deps & WhisperDeps = {}) {
  // OpenAI chosen (or the default): local whisper stands in when there is no key, and when OpenAI refuses or is unreachable (quota, rate limit, outage, offline).
  if (ctx.slots.chosen('transcriber') === 'openai' && localStatus(ctx).ready) {
    const local = whisperTranscriber(ctx, deps), oa = openAiFor(ctx, deps)
    const via = async <T>(f: (t: Transcriber) => Promise<T>): Promise<T> => {
      if (!getOpenAiKey(ctx)) return f(local)
      try { return await f(oa) } catch (e) {
        if (!(e instanceof TranscriptionError) || e.code !== 'provider' || e.auth) throw e
        log.warn('transcription', `[stt] OpenAI failed (${e.message}); using local whisper`)
        return f(local)
      }
    }
    return { partial: (a, o) => via((t) => t.partial ? t.partial(a, o) : t.transcribe(a, { ...o, fast: true })), transcribe: (a, o) => via((t) => t.transcribe(a, o)) } satisfies Transcriber
  }
  try { return ctx.slots.get('transcriber') } catch (e) {
    if (e instanceof SlotError && !ctx.settings.get().capabilities.transcriber && getOpenAiKey(ctx)) return openAiFor(ctx, deps)
    throw e
  }
}

/** Speech to text for Meetings: provides the `transcriber` slot (OpenAI or local whisper) and the local whisper setup routes. No Bot tools. */
export function makeTranscription(deps: Deps & WhisperDeps = {}): PluginManifest {
  return {
    id: 'transcription',
    name: 'Transcription',
    icon: 'mic',
    version: '1.0.0',
    description: 'Speech to text for meetings',
    tools: [],
    hot: [],
    outbound: [],
    suggestable: false,
    listed: false,
    defaultEnabled: false, // no Bot tools: the slot is app-wide, so a Bot never needs it listed
    consumes: ['transcriber'],
    provides: [
      localProvision(deps),
      { slot: 'transcriber', id: 'openai', label: 'OpenAI', description: 'gpt-transcribe for meeting audio; uses the OpenAI key', impl: (ctx) => openAiFor(ctx, deps), status: (ctx) => (getOpenAiKey(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: `OpenAI transcription needs an API key, and Tabs no longer stores one. Set up local transcription in ${SETTINGS_PATHS.meetings}.` }) },
    ],
    start: (ctx) => { clearTempAudio(ctx); return () => clearTempAudio(ctx) },
    halt: () => 0, // start() only removes leftover files; the files plugin stops the recordings it had transcribed
    status: (ctx) => {
      try { transcriberFor(ctx, deps); return { state: 'ready' } } catch {
        const s = ctx.slots.status('transcriber')
        return { state: 'needs_connection', hint: s.state === 'needs_connection' && s.hint ? s.hint : `Install whisper.cpp in ${SETTINGS_PATHS.meetings}.` }
      }
    },
    routes: (app, ctx) => {
      app.get('/api/transcription', (c) => {
        const has = !!getOpenAiKey(ctx), chosen = ctx.slots.chosen('transcriber'), st = ctx.slots.status('transcriber')
        const local = localStatus(ctx)
        // OpenAI chosen with no key falls back to local whisper (see transcriberFor): say so, so the UI can show "Local" instead of "needs a key".
        const stt = chosen === 'openai' && !has && local.ready
        const effective = stt ? 'local' : st.state === 'ready' ? st.provider : !ctx.settings.get().capabilities.transcriber && has ? 'openai' : undefined
        return c.json({ transcriber: { chosen, effective, openaiReady: has, ...(stt ? { fallback: true } : {}) }, local })
      })
      app.get('/api/transcription/local', (c) => c.json(localStatus(ctx)))
      app.post('/api/transcription/local/install', (c) => {
        const no = denyNonOwner(c); if (no) return no
        if (isInstalling()) return c.json({ error: 'busy', message: 'An install is already running.' }, 409)
        if (!findBrew() && !localStatus(ctx).direct) return c.json({ error: 'no_brew', message: 'Homebrew was not found. Run brew install whisper-cpp yourself.' }, 400)
        ctx.audit.log('transcription.local_install', undefined, {})
        void installWhisper(deps, ctx)
        return c.json({ ok: true }, 202)
      })
      app.put('/api/transcription/local/model', async (c) => {
        const no = denyNonOwner(c); if (no) return no
        const b = (await c.req.json().catch(() => ({}))) as { model?: unknown }
        const m = MODELS.find((x) => x.id === b.model)
        if (!m) return c.json({ error: 'bad_model', message: 'Unknown model.' }, 400)
        setModel(ctx, m.id)
        ctx.audit.log('transcription.local_model', undefined, { model: m.id })
        if (!localStatus(ctx).models.find((x) => x.id === m.id)!.ready) void downloadModel(ctx, m.id, deps)
        return c.json(localStatus(ctx))
      })
      // Voice > Speech models: files already on this Mac, "Use existing", remove, and "Unload now".
      app.get('/api/transcription/local/existing', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ files: discoverExisting(ctx) }) })
      app.post('/api/transcription/local/link', async (c) => {
        const no = denyNonOwner(c); if (no) return no
        const b = (await c.req.json().catch(() => ({}))) as { model?: unknown; path?: unknown }
        if (typeof b.model !== 'string' || typeof b.path !== 'string') return c.json({ error: 'bad_request', message: 'Name a model and a file.' }, 400)
        try { linkModel(ctx, b.model, b.path) } catch (e) { return c.json({ error: 'bad_file', message: e instanceof Error ? e.message : 'That file cannot be used.' }, 400) }
        setModel(ctx, b.model)
        ctx.audit.log('transcription.local_link', undefined, { model: b.model })
        return c.json(localStatus(ctx))
      })
      app.delete('/api/transcription/local/models/:id', (c) => {
        const no = denyNonOwner(c); if (no) return no
        const id = c.req.param('id')
        if (!MODELS.some((m) => m.id === id)) return c.json({ error: 'bad_model', message: 'Unknown model.' }, 400)
        try { removeModel(ctx, id) } catch (e) { return c.json({ error: 'in_use', message: e instanceof Error ? e.message : 'Could not remove it.' }, 400) }
        ctx.audit.log('transcription.local_remove', undefined, { model: id })
        return c.json(localStatus(ctx))
      })
      app.post('/api/transcription/local/unload', (c) => { const no = denyNonOwner(c); if (no) return no; unloadNow(); return c.json(localStatus(ctx)) })
    },
  }
}

export default makeTranscription()
