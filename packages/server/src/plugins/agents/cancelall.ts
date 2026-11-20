/** The whole message is a cancel-everything command ("nvm cancel all tasks", "stop everything"); anything with more words ("cancel all my meetings") is not. */
export const CANCEL_ALL = /^\s*(?:(?:nvm|nevermind|never mind|ok(?:ay)?|hey|please|just)[\s,.!-]+)*(?:cancel|stop|quit|kill|abort|halt)\s+(?:(?:them\s+)?all|everything)(?:\s+(?:of (?:it|that|them)|the (?:work|tasks?|workers?|jobs?)|(?:(?:background|running)\s+)?(?:tasks?|workers?|jobs?|work|agents)))?(?:[\s,.!-]+(?:please|now|right now|immediately))*\s*[.!]*\s*$/i

/** Only the owner's own typed text counts: not a Bot's message, a wrapped payload or a hidden turn. */
export const cancelAllTyped = (req: { text: string; from?: unknown; wrapAs?: string; hidden?: boolean }): boolean => !req.from && !req.wrapAs && !req.hidden && CANCEL_ALL.test(req.text)

/** The model's heads-up after the stop (undefined when nothing was running). */
export const cancelNotice = (ids: string[]): { preface: string } | undefined =>
  ids.length ? { preface: `<notice>The owner asked to cancel everything. Boathouse already stopped ${ids.length} running worker(s) (${ids.join(', ')}) and dropped their queued follow-ups; do not restart them. Confirm briefly.</notice>` } : undefined
