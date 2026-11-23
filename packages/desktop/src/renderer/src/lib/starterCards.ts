/** The six starter prompts of an empty chat (and of first-run step 4). Each works with a fresh Bot and no connected tools: the ones that need Calendar or Mail say so and ask before using anything. */
export interface StarterCard { id: string; tag: string; text: string }
export const STARTER_CARDS: readonly StarterCard[] = [
  { id: 'flight', tag: 'Uses the browser', text: 'Find me a cheaper flight on this page' },
  { id: 'tabs', tag: 'Uses the browser', text: 'Summarize my open tabs' },
  { id: 'watch', tag: 'Uses the browser', text: 'Watch this page for changes' },
  { id: 'week', tag: 'Calendar', text: 'Plan my week from my calendar' },
  { id: 'mail', tag: 'Mail', text: 'Draft replies to my unread email' },
  { id: 'brief', tag: 'Uses the browser', text: 'Research a topic and write me a one-page brief' },
]
/** A crew's empty chat: prompts that use the whole crew (several Bots, shared files), not one Bot and the browser. */
export const CREW_STARTER_CARDS: readonly StarterCard[] = [
  { id: 'crew-intro', tag: 'Whole crew', text: 'Have each Bot say what it is best at' },
  { id: 'crew-split', tag: 'Whole crew', text: 'Split this goal into parts and give each Bot one' },
  { id: 'crew-takes', tag: 'Whole crew', text: 'Ask every Bot for its take on a decision, then sum it up' },
  { id: 'crew-review', tag: 'Hand-off', text: 'Have one Bot draft it and another review it' },
  { id: 'crew-brief', tag: 'Shared files', text: 'Write a shared brief for the crew in its files' },
  { id: 'crew-standup', tag: 'Whole crew', text: 'Stand-up: what is each Bot on, and what is stuck?' },
]
export const STARTER_HEADING = 'What can I do for you?'
export const STARTER_SUB = 'Pick a starter or type your own. Nothing runs until you send.'
