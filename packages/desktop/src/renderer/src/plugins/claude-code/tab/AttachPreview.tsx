import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Dialog, Skeleton } from '../../../ui'
import { isMarkdownName, mediaKind } from './FileViews'
import { PlainMarkdown } from './PlainMarkdown'
import { fenced, textOf } from './previewText'
import { t } from '../../../../../shared/i18n'

/** An attached file, shown from its own bytes. Nothing in it runs: HTML and SVG are read as source, a picture is an <img>. */
export function AttachPreview({ name, load, onClose }: { name: string; load(): Promise<Blob>; onClose(): void }) {
  const [st, setSt] = useState<{ url?: string; text?: string | null; type?: string; err?: string }>({})
  useEffect(() => {
    let url: string | undefined, dead = false
    void load().then(async (b) => { const text = await textOf(b); if (dead) return; url = URL.createObjectURL(b); setSt({ url, text, type: b.type }) }).catch((e) => { if (!dead) setSt({ err: errText(e) }) })
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- one file per dialog
  const { url, text, type, err } = st
  const media = mediaKind(name)
  const pdf = /\.pdf$/i.test(name) || type === 'application/pdf'
  return (
    <Dialog title={name} size="lg" onClose={onClose} footer={<>{url && <Button variant="ghost" data-testid="ct-preview-save" onClick={() => { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove() }}>{t('Download')}</Button>}<Button onClick={onClose}>{t('Close')}</Button></>}>
      <div className="ct-preview" data-testid="ct-preview">
        {err ? <Banner kind="error">{err}</Banner>
          : !url ? <Skeleton lines={3} />
          : type?.startsWith('image/') || (media === 'image' && text == null) ? <img src={url} alt={name} />
          : media === 'audio' ? <audio src={url} controls aria-label={name} />
          : media === 'video' ? <video src={url} controls aria-label={name} />
          : pdf ? <Button onClick={() => window.open(url, '_blank', 'noopener')}>{t('Open PDF')}</Button>
          : text != null ? <PlainMarkdown text={isMarkdownName(name) ? text : fenced(name, text)} />
          : <p className="hint">{t('No preview for this kind of file.')}</p>}
      </div>
    </Dialog>
  )
}
