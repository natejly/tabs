/** Words that only say "received": every word of a bare acknowledgement is one of these, or filler. */
const ACK = "no thanks|no thank you|thanks|thank you|thank u|thx|tysm|ty|cheers|ok|okay|okie|k|kk|cool|nice|neat|sweet|great|perfect|awesome|amazing|excellent|brilliant|wonderful|fantastic|lovely|beautiful|good|fine|yes|yep|yeah|yup|sure|got it|gotcha|understood|noted|sounds good|looks good|lgtm|danke|merci|gracias|grazie|obrigado|obrigada|love it|love that|love this|makes sense|fair enough|no worries|no problem|well done|congrats|wow|yay|haha|lol|keep it up"
const FILLER = "so|very|really|super|much|a lot|a ton|a bunch|again|man|mate|dude|buddy|friend|all|then|and|a|that's|that is|that was|it's|this is|you're the best|you are the best|to know|to hear|exactly|what i needed|what i wanted|works for me|as always"
const BARE = new RegExp(`^(?:(?:${ACK}|${FILLER})(?: |$))+$`)
const SAYS_ACK = new RegExp(`(?:^| )(?:${ACK})(?: |$)`)
const PICTURES = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\uFE0F]/gu
// "thanks for fixing the tests": what the thanks are for asks for nothing, unless more words are joined on.
const THANKED = /\b(thanks|thank you|thx)((?: \w+){0,3}) for (?![^,.;:\n]*\b(?:and|but|now|then|also|please|can|could)\b)[^,.;:\n]{1,60}/

/** "nice find", "great save": the noun belongs to the praise. On its own, or behind a comma ("great, save it"), the same word can ask for something. */
const PRAISE = /\b(nice|neat|great|good|perfect|awesome|amazing|excellent|brilliant|wonderful|fantastic|lovely|beautiful) (?:work|job|one|stuff|idea|call|catch|help|news|find|save|update|read|shot|point|thinking|touch|move|progress|start)\b/g

/** A message that only acknowledges ("thanks!", "ok great", a thumbs up): nothing in it to do or to answer. Strict: one word it does not know makes it an ordinary message. `name`: who it is said to, so "thanks Ada" counts. */
export function isBareAck(text: string, name = ''): boolean {
  const raw = text.trim().toLowerCase().replace(/\u2019/g, "'")
  if (!raw || raw.length > 100 || /[?\u2753\u2754]/.test(raw)) return false
  const who = name.trim().toLowerCase()
  const said = (who ? raw.split(`@${who}`).join(' ').split(who).join(' ') : raw).replace(PICTURES, ' ').replace(/ +/g, ' ').replace(THANKED, '$1$2').replace(PRAISE, '$1')
  const s = said.replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return s ? BARE.test(s) && SAYS_ACK.test(s) : raw.replace(PICTURES, '').trim() === '' // only pictures
}
