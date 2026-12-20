import { useEffect, useState } from 'react'
import { on } from '../lib/bus'
import { Button, Dialog, MenuTrigger } from '../ui'
import { getEditor, getSshHost, openIn, setEditor, setSshHost, useEditorChoices } from '../lib/editorPref'

/**
 * "Open in <editor>" with a menu to pick the editor; the pick is remembered and used for the next open and for file links in replies.
 * `remote`: the folder is on another computer, so the open goes over SSH (VS Code Remote-SSH, Zed, JetBrains Gateway) to the address the owner set for that computer.
 */
export function OpenInEditor({ file, line, remote, sessionId }: { file: string; line?: number; remote?: { id: string; label?: string }; /** The session whose Open in editor chord (⌘⇧O) this button answers. */ sessionId?: string }) {
  const [cur, setCur] = useState(getEditor)
  const [ask, setAsk] = useState<string | null>(null)
  const [host, setHost] = useState('')
  const choices = useEditorChoices(cur)
  const label = choices.find((e) => e.id === cur)?.label ?? 'editor'
  const go = (h?: string) => {
    if (!remote) return void openIn(file, line ? { line } : undefined)
    const to = h ?? getSshHost(remote.id)
    if (!to) { setHost(''); setAsk('No SSH route'); return }
    void window.desktop.openRemoteEditor(cur, to, file, line ? { line } : undefined).then((ok) => { if (!ok) setAsk(`${label} has no SSH link, or the address is not valid`) }).catch(() => setAsk('Could not open the link'))
  }
  useEffect(() => (sessionId ? on('code:open-editor', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId === sessionId) go() }) : undefined)) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="open-in-editor">
      <Button size="sm" variant="ghost" icon="code" onClick={() => go()}>Open in {label}</Button>
      <MenuTrigger label="Choose editor" items={[
        ...choices.map((e) => ({ label: e.label, checked: e.id === cur, onSelect: () => { setEditor(e.id); setCur(e.id) } })),
        ...(remote ? [{ label: 'Set SSH address…', onSelect: () => { setHost(getSshHost(remote.id) ?? ''); setAsk('SSH address') } }] : []),
      ]}>
        {(p) => <Button size="sm" variant="ghost" icon="chevron" aria-label="Choose editor" {...p} />}
      </MenuTrigger>
      {ask && remote && (
        <Dialog title={ask} size="sm" onClose={() => setAsk(null)} footer={<>
          <Button onClick={() => setAsk(null)}>Cancel</Button>
          <Button variant="primary" disabled={!host.trim()} onClick={() => { setSshHost(remote.id, host.trim()); setAsk(null); go(host.trim()) }}>Save and open</Button>
        </>}>
          <p className="hint">{remote.label ?? 'That computer'} is not this one. {label} reaches it over SSH, with your own key, at the address you give here (for example me@box.local or a Tailscale name). Unverified: no remote machine was available to test this.</p>
          <input className="input" aria-label="SSH address" value={host} placeholder="me@host" onChange={(e) => setHost(e.target.value)} />
        </Dialog>
      )}
    </span>
  )
}
