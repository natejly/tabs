// A question and its answer on one line, opening to the full text, as T3 Code draws them. See THIRD_PARTY_NOTICES.md.
import { useContext, useLayoutEffect, useState, type CSSProperties } from 'react'
import { Collapse } from '../../../components/entries/Collapse'
import { Icon } from '../../../components/icons'
import { clock } from '../../../lib/timeFormat'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { askLine, askWhy, type AskAnswer, type AskRow } from './asks'
import { capped, visible } from './clean'
import { SentFile } from './ComposerExtras'
import { FindTarget } from './FindTarget'
import { RowSession } from './ToolThumbs'
import './questionRow.css'

/** What stands where an answer would: how the question ended, or that it has not. */
const endOf = (s: AskRow['state']): string => (s === 'waiting' || s === 'open' ? t('Waiting for your answer') : s === 'answered' ? t('Answered') : s === 'dismissed' ? t('Dismissed') : s === 'timeout' ? t('No answer in time') : s === 'unseen' ? t('Not shown') : t('No answer'))

export function QuestionRow({ row }: { row: AskRow }) {
  const found = useContext(FindTarget) === row.seq
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => { if (found) setOpen(true) }, [found])
  const { question, answer } = askLine(row)
  const q = visible(question || t('Question')), end = endOf(row.state), why = askWhy(row)
  return (
    <div className="tl-entry tl-ask" data-seq={row.seq} data-testid="tl-ask" data-state={row.state}>
      <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="tl-ico"><Icon name="chat" size={14} /></span>
        <span className="tl-ask-line" style={{ '--q': `${q.length + 2}ch` } as CSSProperties}>
          <span className="tl-ask-q truncate">{q}</span>
          {answer ? <span className="tl-ask-a truncate">{visible(answer)}</span> : <span className="tl-ask-end truncate">{end}</span>}
        </span>
        {row.at ? <span className="tl-time tnum">{clock(row.at)}</span> : null}
        <span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
      </Button>
      <Collapse open={open} lazy>
        <dl className="tl-ask-body">
          {(row.questions.length ? row.questions : ['']).map((text, i) => <div key={i}><dt>{visible(text || t('Question'))}</dt><dd><Answer a={row.answers?.[i]} end={end} /></dd></div>)}
        </dl>
        {why && <p className="tl-ask-why">{visible(capped(why, 8000))}</p>}
      </Collapse>
    </div>
  )
}

function Answer({ a, end }: { a?: AskAnswer; end: string }) {
  const sid = useContext(RowSession)
  if (!a || (!a.text && !a.files?.length)) return <span className="tl-ask-end">{end}</span>
  return (
    <>
      {a.text && <span className="tl-ask-full">{visible(a.text)}</span>}
      {a.files?.length ? <div className="ct-sent">{a.files.map((f, i) => (sid && f.ref ? <SentFile key={i} sessionId={sid} a={f.ref} /> : <span key={i} className="ct-att-chip"><span className="ct-att-ico"><Icon name="file" size={14} /></span><span className="ct-att-name truncate">{visible(f.name)}</span></span>))}</div> : null}
    </>
  )
}
