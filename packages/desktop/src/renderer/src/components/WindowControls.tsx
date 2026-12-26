import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../shared/i18n'
import { Button } from '../ui'

/** Linux draws no system buttons on a see-through window (Electron drops titleBarOverlay there), so the page draws them. Nothing elsewhere. They sit on <body>, over Settings, setup and any dialog, as system buttons would (`data-ui-live`: a dialog leaves them usable). */
export function WindowControls() {
  const env = window.desktop?.environment
  const [max, setMax] = useState(() => document.documentElement.hasAttribute('data-square')) // main.tsx keeps the attribute, and may have heard first
  useEffect(() => window.desktop?.onA11y?.((s) => setMax(!!s.square)), [])
  if (env?.platform !== 'linux' || !env.vibrancy || !window.desktop.windowControl) return null
  const act = window.desktop.windowControl
  return createPortal(
    <div className="win-ctl" data-ui-live="">
      <Button variant="ghost" aria-label={t('Minimize')} onClick={() => act('minimize')}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 7.5h8" /></svg></Button>
      <Button variant="ghost" aria-label={max ? t('Restore') : t('Maximize')} onClick={() => act('maximize')}><svg viewBox="0 0 10 10" aria-hidden="true">{max ? <path d="M1 3.5h5.5V9H1zM3.5 3.5V1H9v5.5H6.5" /> : <path d="M1.5 1.5h7v7h-7z" />}</svg></Button>
      <Button variant="ghost" aria-label={t('Close')} onClick={() => act('close')}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg></Button>
    </div>, document.body)
}
