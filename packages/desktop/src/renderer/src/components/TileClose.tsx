import { Icon } from './icons'
import { Tip } from '../ui'

/** Minimize + close for a tile, rendered in the tile chat's own head so they never overlap the right panel. */
export function TileControls({ label, onMinimize, onClose }: { label: string; onMinimize(): void; onClose(): void }) {
  return (
    <>
      <Tip label="Minimize">
        <button type="button" className="tile-min" aria-label={`Minimize ${label}`} onClick={onMinimize}><Icon name="minus" size={12} /></button>
      </Tip>
      <TileClose label={label} onClose={onClose} />
    </>
  )
}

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
