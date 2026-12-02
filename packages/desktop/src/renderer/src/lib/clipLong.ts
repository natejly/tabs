const MAX_CHARS = 1500
const MAX_LINES = 16

/** The part of a long owner message shown before "Show more": at most 16 lines and 1,500 characters. Undefined when the whole text fits. */
export function clipLong(text: string): string | undefined {
  const lines = text.split('\n')
  if (text.length <= MAX_CHARS && lines.length <= MAX_LINES) return undefined
  return lines.slice(0, MAX_LINES).join('\n').slice(0, MAX_CHARS).trimEnd() + '…'
}
