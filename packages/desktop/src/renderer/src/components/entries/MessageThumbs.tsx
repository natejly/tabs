import type { ImageInput } from '@boathouse/protocol'
import { useState } from 'react'
import { emit } from '../../lib/bus'
import { ImageViewer } from '../ImageViewer'
import { t } from '../../../../shared/i18n'
import { Button } from '../../ui'

const ext = (mt: string) => mt.split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*/, '') || 'png'

/** The pictures a message carries: thumbnails that open the viewer (previous and next across them, zoom, save, copy, Add to chat). */
export function MessageThumbs({ agentId, images }: { agentId: string; images: ImageInput[] }) {
  const [at, setAt] = useState<number | null>(null)
  const src = (im: ImageInput) => `data:${im.mediaType};base64,${im.dataBase64}`
  const cur = at === null ? undefined : images[at]
  return (
    <div className="thumbs">
      {images.map((im, i) => (
        <Button key={i} variant="ghost" size="sm" className="thumb-btn" aria-label={`Open picture ${i + 1} of ${images.length}`} onClick={() => setAt(i)}>
          <img className="thumb" alt={t('Attached')} src={src(im)} />
        </Button>
      ))}
      {cur && <ImageViewer src={src(cur)} name={`image-${at! + 1}.${ext(cur.mediaType)}`} count={images.length} index={at!} onIndex={setAt} onClose={() => setAt(null)}
        onAdd={(file) => { emit('composer-add-files', { agentId, files: [file] }); setAt(null) }} />}
    </div>
  )
}
