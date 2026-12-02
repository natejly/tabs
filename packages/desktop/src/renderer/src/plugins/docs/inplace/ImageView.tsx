import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useCallback } from 'react'
import { imgSize } from '../../../lib/embeds'
import { ImgResizeCtx, MdImg } from '../../../components/MdEmbed'

/** An image drawn by the viewer's own resolver (Bot files, relative paths, remote chips, `alt|300` sizing); dragging the corner writes the width back into alt. */
export function ImageView({ node, updateAttributes, selected }: NodeViewProps) {
  const { src, alt, title } = node.attrs as { src?: string; alt?: string | null; title?: string | null }
  const resize = useCallback((_img: HTMLImageElement, w: number) => updateAttributes({ alt: `${imgSize(alt ?? '').alt}|${w}` }), [alt, updateAttributes])
  return (
    <NodeViewWrapper as="span" className={`ip-image${selected ? ' selected' : ''}`} contentEditable={false}>
      <ImgResizeCtx.Provider value={resize}><MdImg src={src} alt={alt ?? ''} title={title ?? undefined} /></ImgResizeCtx.Provider>
    </NodeViewWrapper>
  )
}
