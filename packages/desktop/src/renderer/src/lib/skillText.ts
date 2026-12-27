/** Skills and tools for people: the id as a name ("how-boathouse-works" -> "How Tabs works") and the description's first sentence, without "Use when asked to..." and the "Load it when..." text written for the model. Dev mode shows skills raw. */
const FORMATS: Record<string, string> = { pptx: 'PowerPoint', docx: 'Word', xlsx: 'Excel', pdf: 'PDF', csv: 'CSV' }
export const skillTitle = (id: string): string => {
  const t = id.replace(/boathouse/gi, 'Tabs').replace(/[-_]+/g, ' ').trim().split(' ').map((w) => FORMATS[w.toLowerCase()] ?? w).join(' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
export const skillBlurb = (d: string): string => {
  const first = d.split(/\s[—–]\s|(?<=[.!?])(?<!\b\w\.\w\.)\s/)[0]!.replace(/:\s.*$/, '').replace(/^Use (?:this )?(?:when(?:ever)? asked to|for) /i, '').trim()
  const t = (first || d).replace(/boathouse/gi, 'Tabs')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
