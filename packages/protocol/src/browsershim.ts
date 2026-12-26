// The BROWSER shim of a Tabs terminal (T3's `BROWSER=t3 browser open`). A command that opens a page (a sign-in, a dev server) runs the shim, which prints a private OSC
// sequence into the terminal; the terminal view turns it into a tab. No address of the server and no token travels, so it works the same on this computer and on a paired one.
export const BROWSER_OSC = 7777
/** The shim: writes `ESC ] 7777 ; open ; <url> BEL` to the terminal and prints the address, so it can still be copied. Only http(s) addresses without spaces or control characters.
 *  Anything else goes to the system's own opener, with BROWSER unset so xdg-open cannot come back here. */
export const BROWSER_SHIM_SH = `#!/bin/sh
# Opens a page in Tabs (managed by Tabs).
case "$1" in
  http://*|https://*) ;;
  *) unset BROWSER; exec xdg-open "$@" ;;
esac
case "$1" in *[![:print:]]*|*" "*) exit 1 ;; esac
tabs_open() { printf '\\033]${BROWSER_OSC};open;%s\\007%s\\n' "$1" "$1"; }
{ tabs_open "$1" > /dev/tty; } 2>/dev/null || tabs_open "$1"
`
/** The address in an OSC 7777 payload (`open;<url>`), or null for anything else. */
export function browserOscUrl(data: string): string | null {
  const m = /^open;(https?:\/\/[^\s\x00-\x1f\x7f]{1,2048})$/.exec(data)
  return m ? m[1]! : null
}
