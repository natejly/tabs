/** Files dropped on a sidebar row wait here until that chat's composer takes them (it may mount after the Bot is selected). */
const stash = new Map<string, File[]>()
export const stashDrop = (id: string, files: File[]): void => void stash.set(id, [...(stash.get(id) ?? []), ...files])
export function takeDrop(id: string): File[] | null {
  const f = stash.get(id)
  stash.delete(id)
  return f?.length ? f : null
}
