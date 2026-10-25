/** True when the reader is at the bottom, so the log should keep following new lines. */
export function nearBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, slack = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < slack
}
