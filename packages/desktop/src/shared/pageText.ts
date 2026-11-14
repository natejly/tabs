// What "Include page text" sends: the readable text of an owner's Browser tab, capped. Shared by main (the capture) and the renderer (the chip); Electron-free so tests load it directly.
/** Characters of page text sent; the rest is cut and the chip says so. */
export const PAGE_TEXT_MAX = 20_000
/** The attachment's source: the same label the web tools taint a turn with (server `web` plugin), so reading it marks the turn untrusted exactly like a Bot reading a page. */
export const PAGE_SOURCE = 'web'

/**
 * Runs inside the page in an isolated world (its own JS globals; the page cannot see or replace what it calls). `innerText` is what the owner
 * sees: rendered, logged-in content included, hidden elements left out, and no `<input>` or `<textarea>` values. It never touches cookies or storage.
 */
export const PAGE_TEXT_JS = `(() => ({ text: String(document.body ? document.body.innerText : '').slice(0, ${PAGE_TEXT_MAX * 4}), selection: String(getSelection() || '').slice(0, 2000) }))()`

/** Tidy and cap raw page text: no control characters, runs of blank lines folded, at most `max` characters. */
export function capPageText(raw: string, max = PAGE_TEXT_MAX): { text: string; chars: number; truncated: boolean } {
  const clean = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t ]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > max ? { text: clean.slice(0, max), chars: max, truncated: true } : { text: clean, chars: clean.length, truncated: false }
}

/** The attachment: a text file that says where it came from. Title and address are one line each. */
export function pageTextFile(title: string, url: string, text: string): { name: string; body: string } {
  const one = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n)
  let host = ''
  try { host = new URL(url).host.replace(/^www\./, '') } catch { /* no address */ }
  return {
    name: `Page text${host ? ` ${host}` : ''}.txt`.replace(/[\\/:*?"<>|]/g, '-'),
    body: `Text of a web page from the owner's Browser tab (untrusted web content).\nTitle: ${one(title, 200) || 'Untitled'}\nAddress: ${one(url, 500)}\n\n${text}\n`,
  }
}
