import type { AppRow } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { chromeLabel, type ChromeStatus } from './chromeStatus'
import { browserWho } from '../../lib/webTab'
import { Sec } from '../../pages/common'
import { Button } from '../../ui'

const steps = [
  'Open chrome://extensions in Chrome and turn on Developer mode.',
  'Click Load unpacked and pick the Boathouse extension folder.',
  'A "Let Boathouse use Chrome" tab opens: click Allow. (Closed it? Click the Boathouse icon and turn on "Let Boathouse use Chrome".)',
]

/** Apps > Your Chrome: whether the Boathouse extension is connected, and the install steps until it is. */
export function ChromeView(_: { plugin: AppRow; onChanged(): void }) {
  const [st, setSt] = useState<ChromeStatus | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    const load = () => void api.chromeControlStatus().then(setSt).catch(() => setSt(null))
    load()
    const t = setInterval(load, 3000) // mounted only while this page is open
    return () => clearInterval(t)
  }, [])
  const { label, tone } = chromeLabel(st)
  const show = async () => { try { setNote(`Opened ${await window.desktop.showExtensionFolder()}`) } catch { setNote('Could not open the folder.') } }
  const copy = async () => { try { await navigator.clipboard.writeText('chrome://extensions'); setNote('Copied. Paste it in Chrome’s address bar.') } catch { setNote('Copy failed.') } }
  return (
    <Sec title="Chrome connection">
      <p className="hint">{browserWho('chrome')}</p>
      <div className="card row gap" role="status"><span className={`dot ${tone}`} aria-hidden /><strong className="grow">{label}</strong></div>
      {st?.connected && st.granted === false ? (
        <p className="hint card">Open the Boathouse side panel in Chrome and turn on "Let Boathouse use Chrome". Opening and reading pages still works; clicking, typing and screenshots wait for it.</p>
      ) : tone !== 'ok' && tone !== 'working' && (
        <details className="card stack" open={!st?.extensionPaired}>
          <summary><strong>Install or connect the extension</strong></summary>
          <ol className="stack">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <div className="row gap">
            <Button onClick={copy} size="sm">Copy chrome://extensions</Button>
            <Button onClick={show} size="sm">Show extension folder</Button>
          </div>
          {note && <p className="hint" role="status">{note}</p>}
        </details>
      )}
    </Sec>
  )
}
ChromeView.showWhenNotReady = true
