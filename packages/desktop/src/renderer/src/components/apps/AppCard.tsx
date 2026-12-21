import type { ReactNode } from 'react'

/** One card in an apps grid (Connections > Apps, Integrations). The action button, when there is one, is a sibling of the card button, never nested in it. */
export function Card({ icon, title, desc, pill, tone, sub, badge, onClick, footer }: { sub?: string; badge?: string | null; icon: ReactNode; title: string; desc: string; pill: string; tone: string; onClick(): void; footer?: ReactNode }) {
  const card = (
    <button type="button" className="card interactive app-card" onClick={onClick}>
      <span className="row gap">{icon}<span className="grow stack app-card-text"><strong className="truncate">{title}</strong><span className="hint app-desc">{desc}</span></span></span>
      <span className="row gap">{pill && <span className={`badge ${tone}`}>{pill}</span>}{badge && <span className="badge">{badge}</span>}{sub && <span className="hint truncate">{sub}</span>}</span>
    </button>
  )
  return footer ? <div className="app-cell">{card}<div className="app-cell-foot">{footer}</div></div> : card
}
