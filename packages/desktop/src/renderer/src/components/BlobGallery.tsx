import { Fragment } from 'react'
import { BLOB_STATES } from '../lib/blob'
import { Blobotar } from './Blobotar'

const SEEDS = ['ada', 'bob', 'cleo', 'dax', 'eve', 'fynn', 'gus', 'hana', 'ivo', 'juno', 'kit', 'lux']

/** Dev-only (`#blobs`): 12 seeds x every state at 64 px, for the screenshot hook. */
export function BlobGallery() {
  return (
    <div className="blob-grid">
      <span />
      {BLOB_STATES.map((s) => <span key={s}>{s}</span>)}
      {SEEDS.map((seed) => (
        <Fragment key={seed}>
          <span className="blob-cap">{seed}</span>
          {BLOB_STATES.map((s) => <Blobotar key={seed + s} seed={seed} size={64} state={s} alive />)}
        </Fragment>
      ))}
    </div>
  )
}
