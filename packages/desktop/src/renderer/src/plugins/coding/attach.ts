/** Pure parts of attaching files to a coding session: size gate and the message text that carries the saved paths. */
export const MAX_ATTACH_BYTES = 20 * 1024 * 1024

export interface Attached { path: string; name: string; image: boolean }

export const isImageFile = (f: { type: string; name: string }): boolean => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(f.name)

/** Why a file cannot be attached, or null when it can. */
export const attachProblem = (f: { name: string; size: number }): string | null =>
  f.size === 0 ? `${f.name} is empty` : f.size > MAX_ATTACH_BYTES ? `${f.name} is over 20 MB` : null

/** The CLIs read a file from its absolute path, so the message names each one on its own line after the text. */
export function withAttachments(text: string, files: readonly Attached[]): string {
  const lines = files.map((a) => `[${a.image ? 'Image' : 'File'} attached: ${a.path}]`)
  return [text.trim(), ...lines].filter(Boolean).join('\n\n').replace(/\n\n(\[(?:Image|File) attached)/g, '\n$1')
}
