import { Viewer } from '../Viewer'
import { FullView } from '../FullView'
import type { PanelItem } from '../../lib/panel'

/** A viewer in its host with Expand: expanded, it moves into the window-filling overlay instead of mounting twice (two editors on one file would fight). Esc leaves expand. */
export function ExpandableViewer({ item, expanded, onExpand, onClose, className, inTab }: { inTab?: boolean; item: PanelItem; expanded: boolean; onExpand(on: boolean): void; onClose(): void; className?: string }) {
  const v = <Viewer inTab={inTab} key={`${item.type}:${item.id}`} item={item} expanded={expanded} onExpand={() => onExpand(!expanded)} onClose={onClose} />
  return expanded ? <FullView onEscape={() => onExpand(false)}>{v}</FullView> : <div className={className} style={{ display: 'contents' }}>{v}</div>
}
