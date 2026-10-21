import type { AgentStatus } from '@grokbot/protocol'
import { useId } from 'react'
import { blobShape } from '../lib/blob'

export type BlobStatus = AgentStatus | 'happy'
export const BLOB_SIZES = { sm: 24, md: 32, lg: 40, xl: 64 } as const

export function Blobotar({ seed, color, status = 'idle', size = 'md', ring }: {
  seed: string
  color: string
  status?: BlobStatus
  size?: keyof typeof BLOB_SIZES | number
  /** Quiet outline in the status color. */
  ring?: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const { path, eyes, hue } = blobShape(seed)
  const px = typeof size === 'number' ? size : BLOB_SIZES[size]
  const fill = color || '#888'
  const ex = 50 + eyes.dx, ey = 46 + eyes.dy
  return (
    <svg
      className={`blobotar st-${status}${ring ? ' ringed' : ''}`}
      width={px} height={px} viewBox="0 0 100 100" aria-hidden="true"
      style={{ ['--ring' as string]: `var(--st-${status === 'happy' ? 'idle' : status}, transparent)` }}
    >
      <defs>
        <radialGradient id={`g${uid}`} cx="35%" cy="28%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.38" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="blob-body">
        <path d={path} fill={fill} style={{ filter: `hue-rotate(${hue}deg)` }} />
        <path d={path} fill={`url(#g${uid})`} />
        <g className="blob-eyes">
          {[-1, 1].map((s) => (
            <g key={s} transform={`translate(${ex + (s * eyes.gap) / 2} ${ey})`}>
              <circle r={eyes.size} fill="#1b1d24" />
              <circle cx={-eyes.size * 0.3} cy={-eyes.size * 0.35} r={eyes.size * 0.34} fill="#fff" />
            </g>
          ))}
        </g>
      </g>
    </svg>
  )
}
