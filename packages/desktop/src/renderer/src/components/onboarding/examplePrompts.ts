/** Read-only or draft-only example prompts, fixed strings. */
export const chipsFor = (connected: Set<string>): string[] => [
  'What can you help me with?',
  connected.has('google') ? "What's on my calendar today, and anything urgent in my inbox?" : 'Plan a 3-day trip to Lisbon and save it as a doc.',
  connected.has('imessage') ? 'Summarize my unread texts.' : 'Make a chart of how I might split a 3000 euro budget.',
]
