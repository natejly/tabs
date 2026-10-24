import { Icon } from './icons'
import { Tip } from '../ui'

/** The one close control for every tile and minimized chip: same place, size, hover, focus ring and tooltip. */
export function TileClose({ label, onClose }: { label: string; onClose(): void }) {
  return (
    <Tip label="Close tile">
      <button type="button" className="tile-close" aria-label={`Close ${label}`} onClick={(e) => { e.stopPropagation(); onClose() }}>
        <Icon name="x" size={12} />
      </button>
    </Tip>
  )
}
