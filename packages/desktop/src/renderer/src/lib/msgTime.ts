/** Per-message time: "3:04 PM" today, "Oct 26, 3:04 PM" for earlier days. */
export function msgTime(at: number, now = Date.now()): string {
  const d = new Date(at)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date(now).toDateString() ? t : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${t}`
}
