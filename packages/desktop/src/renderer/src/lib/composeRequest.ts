let composeAt = 0
const COMPOSE_TTL = 3000 // a request nobody consumed (no composer there: crew, coding off) must not steal focus from a later, ordinary open
export const markComposeRequest = (now = Date.now()): void => { composeAt = now }
export const consumeComposerFocus = (now = Date.now()): boolean => { const w = composeAt > 0 && now - composeAt < COMPOSE_TTL; composeAt = 0; return w }
