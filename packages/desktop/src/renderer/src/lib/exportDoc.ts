export type ExportFormat = 'md' | 'html' | 'pdf'

/** Document name to a file stem: no path, no extension, nothing a save dialog or filesystem rejects. */
export const exportStem = (name: string): string =>
  (name.split(/[\\/]/).pop() ?? '').replace(/\.(md|markdown|txt)$/i, '').replace(/[:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'document'

export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** One self-contained page: the app's css (already resolved against the theme attributes on <html>) plus the rendered body. */
export const standaloneHtml = (title: string, body: string, css: string, htmlAttrs = ''): string =>
  `<!doctype html><html${htmlAttrs ? ' ' + htmlAttrs : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${css.replace(/<\/style/gi, '<\\/style')}</style><style>body{margin:0;background:var(--bg,#fff);color:var(--text,#111)}main{max-width:780px;margin:0 auto;padding:32px 24px}.md-embed iframe{width:100%;border:1px solid var(--border,#ddd);border-radius:8px;background:#fff}</style></head><body><main>${body}</main></body></html>`
