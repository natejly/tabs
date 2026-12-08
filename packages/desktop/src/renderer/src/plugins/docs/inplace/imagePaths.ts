/** The src to write for a library image from a doc in `dir`: relative to the doc's folder when it sits inside it, else the library path (the resolver tries both). Spaces and parens are escaped so the markdown link stays one token. */
export function imageSrc(path: string, dir = ''): string {
  const rel = dir && path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : path
  return encodeURI(rel).replace(/\(/g, '%28').replace(/\)/g, '%29')
}
/** Alt text for a new image: its file name without the extension. */
export const imageAlt = (name: string): string => name.replace(/\.[a-z0-9]+$/i, '').replace(/[[\]|]/g, ' ').trim()
