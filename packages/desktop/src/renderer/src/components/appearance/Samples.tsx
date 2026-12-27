import { useState } from 'react'
import { t } from '../../../../shared/i18n'
import { Button } from '../../ui'
import './appearance.css'

/** What the font settings look like: it reads the same CSS variables as the message box, code blocks and terminal. */
export function FontSample({ terminal }: { terminal: boolean }) {
  return (
    <div className="font-sample" role="img" aria-label={t('Font preview')}>
      <p className="sample-prompt">{t('Fix the flaky test and tell me what was wrong.')}</p>
      <pre className="sample-code">
        <span className="kw">const</span> total = <span className="num">10</span> <span className="note">// 0O 1lI</span>{'\n'}
        <span className="kw">return</span> <span className="str">{'`${total} files`'}</span>
      </pre>
      {terminal && <pre className="sample-term">$ pnpm test</pre>}
    </div>
  )
}

/** A tiny window whose side panels slide with the panel animation time; press to replay. Reduce Motion makes it instant, like the real ones. */
export function PanelPreview() {
  const [open, setOpen] = useState(true)
  return (
    <Button variant="ghost" className={open ? 'panel-preview open' : 'panel-preview'} aria-label={t('Replay panel animation preview')} onClick={() => setOpen((v) => !v)}>
      <span className="pp-side" />
      <span className="pp-chat"><i /><i /><i /></span>
      <span className="pp-tabs" />
    </Button>
  )
}
