/** About how many characters fit on a line of the 736px lane at the message size. */
const LINE = 95
/** A Bot's prompt longer than about two lines folds to one. */
export const foldsPrompt = (text: string): boolean => text.trim().split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / LINE)), 0) > 2
/** What the folded line shows: the first line with words in it. */
export const firstLine = (text: string): string => (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 300)
