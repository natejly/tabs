/** The engine the start box opens on: the Bot's own configured one, unless an engine was picked in this Bot's box (or primed for it); else the last one used; else the first ready. */
export function startEngineId(ready: readonly string[], bot: { id: string; codingEngine?: string }, prefs: { engine?: string; engineBot?: string }): string | undefined {
  const want = bot.codingEngine && prefs.engineBot !== bot.id ? bot.codingEngine : prefs.engine
  return ready.find((id) => id === want) ?? ready.find((id) => id === prefs.engine) ?? ready[0]
}
