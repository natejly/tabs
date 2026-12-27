import type { RecommendedHow } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { useEffect, useState } from 'react'
import { api, errText, type McpFolder, type McpLocalReview } from '../../api'
import { mcpUrlError, runOAuth } from '../../lib/apps'
import { parseMcpJson, type Pasted } from '../../lib/mcpJson'
import { SecretSourceInput } from '../../plugins/secrets/SecretSourceInput'
import { Banner, Field, Modal, Segmented, Button, Checkbox } from '../../ui'
import { t, tn } from '../../../../shared/i18n'

interface Review { tools: { name: string; description: string }[]; hash: string; ticket?: string }
type Kind = 'url' | 'local'

const Tools = ({ tools }: { tools: Review['tools'] }) => (
  <section aria-label={t('Tools')}>
    <p className="hint">{tn(tools.length, 'This server offers {n} tool. They are third-party code: read them, then add. They are pinned, and you review any later change.', 'This server offers {n} tools. They are third-party code: read them, then add. They are pinned, and you review any later change.')}</p>
    <ul className="list">{tools.map((t) => <li key={t.name}><div className="stack grow"><span className="mono">{t.name}</span><span className="hint app-desc">{t.description}</span></div></li>)}</ul>
  </section>
)

/** Name + URL + optional bearer token, or a local command; Connect lists the tools; Add approves them (nothing is stored before). */
export function AddMcpDialog({ onClose, onAdded, preset }: { onClose(): void; onAdded(id: string): void; /** A Recommended item: fills the form (name, URL or command); the owner still reviews and presses Connect. */ preset?: { name: string; how: RecommendedHow } }) {
  const how = preset?.how
  const pLocal = how?.kind === 'local' ? how : undefined
  const canLocal = typeof window !== 'undefined' && !!window.desktop // a local command is added from the home Mac only
  const [kind, setKind] = useState<Kind>(pLocal ? 'local' : 'url')
  const [name, setName] = useState(preset?.name ?? '')
  const [url, setUrl] = useState(how?.kind === 'mcp' ? how.url : '')
  const [token, setToken] = useState('')
  const [command, setCommand] = useState(pLocal?.command ?? '')
  const [argsText, setArgsText] = useState(pLocal?.args.join('\n') ?? '')
  const [env, setEnv] = useState<{ name: string; value: string }[]>(pLocal?.envNames.map((name) => ({ name, value: '' })) ?? [])
  const [folders, setFolders] = useState<McpFolder[]>([])
  const [unsandboxed, setUnsandboxed] = useState(false)
  const [paste, setPaste] = useState('')
  const [pasted, setPasted] = useState<Pasted[]>([])
  const [review, setReview] = useState<Review | null>(null)
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [cimd, setCimd] = useState<Record<string, unknown> | null>(null)
  const [copied, setCopied] = useState(false)
  const [local, setLocal] = useState<McpLocalReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const urlErr = kind === 'url' && url ? mcpUrlError(url) : null
  const body = { name: name.trim(), url: url.trim(), ...(token ? { token } : {}) }
  const args = argsText.split('\n').map((a) => a.trim()).filter(Boolean)
  const localBody = { name: name.trim(), command: command.trim(), args, env: Object.fromEntries(env.filter((e) => e.name.trim()).map((e) => [e.name.trim(), e.value])), folders, ...(unsandboxed ? { unsandboxed: true } : {}) }
  const locked = !!review || !!local

  useEffect(() => { if (needsSignIn) void api.mcpClientMetadata().then((r) => setCimd(r.document ?? null)).catch(() => setCimd(null)) }, [needsSignIn])
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const connect = () => run(async () => {
    if (kind !== 'url') return setLocal((await api.connectLocal(localBody)) as McpLocalReview)
    const r = (await api.connectApp('mcp', body)) as unknown as Review & { step: string }
    if (r.step === 'signin') setNeedsSignIn(true) // the server wants an OAuth sign-in: the owner clicks Sign in
    else setReview(r)
  })
  // The browser round trip (loopback listener and system browser) lives in the desktop main process; the server holds PKCE and the tokens.
  const signIn = () => run(async () => {
    let r: Review | undefined
    const reg = clientId.trim() ? { clientId: clientId.trim(), ...(clientSecret ? { clientSecret } : {}) } : {}
    await runOAuth({
      listen: () => window.desktop.oauthListen(),
      start: async (redirectUri) => (await api.connectApp('mcp', { ...body, ...reg, step: 'start', redirectUri })) as unknown as { url: string },
      open: (u) => window.desktop.oauthResult(u),
      finish: async (code, state, x) => { r = (await api.connectApp('mcp', { ...body, step: 'finish', code, state, ...x })) as unknown as Review },
    })
    setNeedsSignIn(false)
    setReview(r!)
  })
  const add = () => run(async () => {
    const r = (kind === 'url' ? await api.connectApp('mcp', { ...body, step: 'approve', hash: review!.hash, ...(review!.ticket ? { ticket: review!.ticket } : {}) }) : await api.connectLocal({ ...localBody, step: 'approve', hash: local!.hash })) as { id: string }
    onAdded(`mcp:${r.id}`)
  })
  const fill = (p: Pasted) => {
    setErr(null); setReview(null); setLocal(null); setName(p.name)
    if (p.kind === 'local') { setKind('local'); setCommand(p.command); setArgsText(p.args.join('\n')); setEnv(Object.entries(p.env).map(([n, value]) => ({ name: n, value }))); setFolders([]); setUnsandboxed(false) }
    else { setKind('url'); setUrl(p.url); setToken(p.token ?? '') }
  }
  const parse = () => {
    const r = parseMcpJson(paste)
    setPasted(r.servers); setErr(r.error ?? null)
    if (r.servers.length === 1) fill(r.servers[0]!)
  }
  const pick = async () => { const p = await window.desktop.pickFolder().catch(() => null); if (p && !folders.some((f) => f.path === p)) setFolders([...folders, { path: p, write: false }]) }

  const ready = !!name.trim() && (kind === 'url' ? !!url.trim() && !urlErr : !!command.trim())
  return (
    <Modal title={preset ? t('Add {name}', { name: preset.name }) : t('Add a custom server')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        {review || local
          ? <Button disabled={busy} loading={busy} onClick={add} variant="primary">{t('Add')}</Button>
          : needsSignIn && canLocal
            ? <Button disabled={busy} loading={busy} onClick={signIn} variant="primary">{t('Sign in')}</Button>
            : <Button disabled={busy || !ready || needsSignIn} loading={busy} onClick={connect} variant="primary">{t('Connect')}</Button>}
      </>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {(how?.kind === 'mcp' || how?.kind === 'local') && how.note && <p className="hint">{how.note}</p>}
      {canLocal && !locked && (
        <>
          <Segmented<Kind> label={t('Kind of server')} value={kind} onChange={setKind} options={[{ value: 'url', label: t('Web address') }, { value: 'local', label: t('Local command') }]} />
          <details>
            <summary>{t('Paste a server block')}</summary>
            <p className="hint">{rich('The <m>mcpServers</m> JSON from Claude Desktop, Cursor or a <n>.mcp.json</n> file. It only fills the form below; nothing starts until you press Connect.', { m: (c) => <span className="mono">{c}</span>, n: (c) => <span className="mono">{c}</span> })}</p>
            <textarea className="textarea mono" aria-label={t('Server block')} rows={5} value={paste} placeholder={t('{ "mcpServers": { "name": { "command": "npx", "args": ["-y", "some-server"] } } }')} onChange={(e) => setPaste(e.target.value)} />
            <div className="row gap"><Button type="button" disabled={!paste.trim()} onClick={parse} size="sm">{t('Fill the form')}</Button></div>
            {pasted.length > 1 && (
              <Field label={t('Which server')}>{(id) => <select id={id} className="select" defaultValue="" onChange={(e) => { const p = pasted.find((x) => x.name === e.target.value); if (p) fill(p) }}><option value="" disabled>{t('Choose one…')}</option>{pasted.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}</select>}</Field>
            )}
            {pasted.some((p) => p.kind === 'remote' && p.ignored?.length) && <p className="hint">{t('Headers other than a bearer token are not supported and were left out.')}</p>}
          </details>
        </>
      )}
      <Field label={t('Name')}>{(id) => <input id={id} className="input" value={name} disabled={locked} onChange={(e) => setName(e.target.value)} />}</Field>
      {kind === 'url' ? (
        <>
          <Field label={t('URL')} error={urlErr}>{(id) => <input id={id} className="input" placeholder={t('https://example.com/mcp')} value={url} disabled={locked} onChange={(e) => setUrl(e.target.value)} />}</Field>
          <Field label={t('Bearer token (optional)')}>{(id) => <SecretSourceInput id={id} label={t('Bearer token')} value={token} onChange={setToken} disabled={locked || needsSignIn} input={(p) => <input id={id} className="input" type="password" autoComplete="off" value={p.value} disabled={locked || needsSignIn} onChange={(e) => p.onChange(e.target.value)} />} />}</Field>
          {needsSignIn && !review && (
            <section aria-label={t('Sign in')}>
              <Banner kind="info">{canLocal ? t('This server asks you to sign in. Sign in opens its page in your browser; Tabs keeps the tokens encrypted and never shows them to a Bot.') : t('This server asks you to sign in. Do that from Tabs on the Mac this runs on.')}</Banner>
              <details>
                <summary>{t('OAuth client ID (only if the server asks for one)')}</summary>
                <Field label={t('Client ID')}>{(id) => <input id={id} className="input mono" value={clientId} onChange={(e) => setClientId(e.target.value)} />}</Field>
                <Field label={t('Client secret (optional)')}>{(id) => <SecretSourceInput id={id} label={t('Client secret')} value={clientSecret} onChange={setClientSecret} input={(p) => <input id={id} className="input mono" type="password" autoComplete="off" value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />}</Field>
              </details>
              {cimd && (
                <details>
                  <summary>{t('Client metadata document (unverified)')}</summary>
                  <p className="hint">{t('Publish this JSON at your OAuth client metadata URL (Settings, MCP servers). Servers that support client ID metadata documents then use it instead of registering Tabs. Not tested against a real server yet.')}</p>
                  <pre className="mono pre-wrap">{JSON.stringify(cimd, null, 2)}</pre>
                  <div className="row gap"><Button type="button" size="sm" icon={copied ? 'check' : 'copy'} onClick={() => void navigator.clipboard.writeText(JSON.stringify(cimd, null, 2)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})}>{copied ? t('Copied') : t('Copy JSON')}</Button></div>
                </details>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          <Field label={t('Command')}>{(id) => <input id={id} className="input mono" placeholder={t('npx')} value={command} disabled={locked} onChange={(e) => setCommand(e.target.value)} />}</Field>
          <Field label={t('Arguments (one per line)')}>{(id) => <textarea id={id} className="textarea mono" rows={3} placeholder={t('-y\nsome-mcp-server')} value={argsText} disabled={locked} onChange={(e) => setArgsText(e.target.value)} />}</Field>
          <p className="hint">{t('Put keys and passwords in Environment variables below, not in the arguments.')}</p>
          <section aria-label={t('Environment variables')}>
            <strong>{t('Environment variables')}</strong>
            {env.map((e, i) => (
              <div key={i} className="row gap">
                <input className="input mono" aria-label={t('Variable name')} placeholder={t('NAME')} value={e.name} disabled={locked} onChange={(ev) => setEnv(env.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)))} />
                <SecretSourceInput label={t('Variable value')} value={e.value} disabled={locked} onChange={(v) => setEnv(env.map((x, j) => (j === i ? { ...x, value: v } : x)))} input={(p) => <input className="input mono" type="password" autoComplete="off" aria-label={t('Variable value')} placeholder={t('value')} value={p.value} disabled={locked} onChange={(ev) => p.onChange(ev.target.value)} />} />
                {!locked && <Button type="button" aria-label={t('Remove variable')} onClick={() => setEnv(env.filter((_, j) => j !== i))} size="sm">{t('Remove')}</Button>}
              </div>
            ))}
            {!locked && <div><Button type="button" onClick={() => setEnv([...env, { name: '', value: '' }])} size="sm">{t('Add variable')}</Button></div>}
            <p className="hint">{t('Only these variables reach the program, stored encrypted. Tabs\'s own keys never do.')}</p>
          </section>
          <section aria-label={t('Folder access')}>
            <strong>{t('Folder access')}</strong>
            <p className="hint">{t('The program can read and write only its own scratch folder. Add the folders it needs.')}</p>
            {folders.map((f, i) => (
              <div key={f.path} className="stack">
                <span className="mono pre-wrap">{f.path}</span>
                <div className="row gap"><select className="select" aria-label={`Access to ${f.path}`} value={f.write ? 'rw' : 'ro'} disabled={locked} onChange={(e) => setFolders(folders.map((x, j) => (j === i ? { ...x, write: e.target.value === 'rw' } : x)))}><option value="ro">{t('Read only')}</option><option value="rw">{t('Read and write')}</option></select>
                {!locked && <Button type="button" aria-label={`Remove ${f.path}`} onClick={() => setFolders(folders.filter((_, j) => j !== i))} size="sm">{t('Remove')}</Button>}</div>
              </div>
            ))}
            {!locked && <div><Button type="button" onClick={() => void pick()} size="sm">{t('Choose folder…')}</Button></div>}
          </section>
          <section aria-label={t('Where it runs')}>
            <strong>{t('Where it runs')}</strong>
            <p className="hint">{t('On this Mac, {v0}', { v0: unsandboxed ? 'with no sandbox.' : 'inside a sandbox: no access to your other files, passwords or apps.' })}</p>
            <Checkbox disabled={locked} className="row gap" checked={unsandboxed} onChange={(v) => setUnsandboxed(v)} label={t('Run without sandbox on this Mac')} />
            {unsandboxed && <Banner kind="warn">{t('This program will run on your Mac with your user\'s access.')}</Banner>}
          </section>
          {command.trim() && <p className="hint">{t('It will run:')} <span className="mono pre-wrap">{[command.trim(), ...args].join(' ')}</span></p>}
          {!locked && <p className="hint">{t('Connect starts the program once to see which tools it offers. Nothing is saved until you press Add.')}</p>}
        </>
      )}
      {review && <Tools tools={review.tools} />}
      {local && (
        <>
          <p className="hint">{t('Exact command:')} <span className="mono pre-wrap">{local.commandLine}</span></p>
          {!local.sandboxed && <Banner kind="warn">{t('This program will run on your Mac with your user\'s access. It will be labelled "Not sandboxed".')}</Banner>}
          <Tools tools={local.tools} />
        </>
      )}
    </Modal>
  )
}
