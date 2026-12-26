import type { ReactNode } from 'react'

/** One card in an apps grid (Settings > Connections). The action button, when there is one, is a sibling of the card button, never nested in it. */
export function Card({ icon, title, desc, pill, tone, sub, badge, tag, onClick, footer }: { sub?: string; badge?: string | null; tag?: string; icon: ReactNode; title: string; desc: string; pill: string; tone: string; onClick(): void; footer?: ReactNode }) {
  const card = (
    <button type="button" className="card interactive app-card" onClick={onClick}>
      <span className="row gap">{icon}<span className="grow stack app-card-text"><strong className="truncate">{title}</strong><span className="hint app-desc">{desc}</span></span></span>
      {(pill || tag || badge || sub) && <span className="row gap wrap">{pill && <span className={`badge ${tone}`}>{pill}</span>}{tag && <span className="badge">{tag}</span>}{badge && <span className="badge">{badge}</span>}{sub && <span className="hint truncate">{sub}</span>}</span>}
    </button>
  )
  return footer ? <div className="app-cell">{card}<div className="app-cell-foot">{footer}</div></div> : card
}
