import type { ThreadInfo } from '@boathouse/protocol'
import { formatRelative } from '../lib/format'
import { STATUS_LABEL, threadStatus, threadTitle } from '../lib/threads'

/** Preview of a thread under its tab: title, status, the last message (two lines), when it was last active. */
export function PeekCard({ t, x, y, instant }: { t: ThreadInfo; x: number; y: number; instant: boolean }) {
  const st = threadStatus(t)
  return (
    <div className={`thread-peek${instant ? ' instant' : ''}`} role="tooltip" style={{ left: x, top: y }}>
      <div className="thread-peek-head"><span className="thread-peek-title truncate">{threadTitle(t)}</span>{st && <span className={`thread-peek-st ${st}`}>{STATUS_LABEL[st]}</span>}</div>
      {t.lastMessage && <div className="thread-peek-text">{t.lastMessage}</div>}
      <div className="thread-peek-foot">Last active {formatRelative(t.lastActivityAt, Date.now())}</div>
    </div>
  )
}
