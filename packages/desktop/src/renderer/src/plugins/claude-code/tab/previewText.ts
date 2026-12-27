/** Longer than this is downloaded, not drawn. */
export const PREVIEW_TEXT_BYTES = 1024 * 1024

/** The file as text, or null when it is not (or is too long to draw). */
export async function textOf(b: Blob): Promise<string | null> {
  if (b.size > PREVIEW_TEXT_BYTES) return null
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await b.arrayBuffer())
    return /[\u0000-\u0008\u000e-\u001a]/.test(text) ? null : text
  } catch { return null }
}

/** As one code block, highlighted by the file's extension; the fence is longer than any inside it. */
export function fenced(name: string, text: string): string {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)))
  return `${fence}${/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? ''}\n${text}\n${fence}`
}
