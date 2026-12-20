import { useEffect, useMemo, useRef } from 'react'
import type { FC } from 'react'
import { EmailComposer } from '../../components/composer/EmailComposer'
import { composeEdits, fromReview, type ComposerState } from '../../lib/composer'
import type { ReviewProps } from '../../widgets/kit'
import { AccountChip } from './accounts'
import { t } from '../../../../shared/i18n'

/** The approval preview of gmail_send / gmail_draft: the shared composer, editing the Bot's proposal. The approval card's own buttons approve. */
export const ComposeReview: FC<ReviewProps> = ({ data: d, pending, onEdits }) => {
  const init = useMemo(() => fromReview(d), []) // eslint-disable-line react-hooks/exhaustive-deps
  const sent = useRef('{}')
  const change = (s: ComposerState) => {
    const e = composeEdits(init, s)
    const j = JSON.stringify(e)
    if (j !== sent.current) { sent.current = j; onEdits(e) }
  }
  useEffect(() => () => onEdits({}), []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!pending) {
    const row = (label: string, v: string) => <div className="cmp-row ro"><span className="cmp-label">{label}</span><span className="om-val">{v}</span></div>
    return (
      <div className="cmp" role="group" aria-label={t('Email')}>
        <div className="cmp-row ro"><span className="cmp-label">{t('From')}</span><AccountChip account={d?.from} /></div>
        {row('To', init.to.join(', '))}
        {init.cc.length > 0 && row('Cc', init.cc.join(', '))}
        {row('Subject', init.subject || '(no subject)')}
        {init.body && <pre className="om-preview">{init.body.slice(0, 200)}</pre>}
      </div>
    )
  }
  return <EmailComposer initial={init} quoted={typeof d?.quoted === 'string' ? d.quoted : undefined} attachments={Array.isArray(d?.attachments) ? d.attachments : undefined} onChange={change} />
}
