import { viewApi } from './viewApi'

/** The server's id for shells that belong to no session: the New tab's terminal (a login shell in the owner's home folder). */
export const HOME = 'home'
const shells = new Map<string, string>() // terminal tab ref -> its shell id, so a remounted tab reattaches instead of starting another

/** The tab's shell: the one already started if it still runs, else a new one. */
export async function ensureHomeShell(ref: string): Promise<string> {
  const known = shells.get(ref)
  if (known && (await viewApi.shells(HOME)).some((x) => x.id === known && x.live)) return known
  const sh = await viewApi.startShell(HOME)
  shells.set(ref, sh.id)
  return sh.id
}
/** Closing the tab ends its shell. */
export function closeHomeShell(ref: string): void {
  const id = shells.get(ref)
  shells.delete(ref)
  if (id) void viewApi.closeShell(HOME, id).catch(() => {})
}
