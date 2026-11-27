/** macOS: keep Tabs a regular app (menu bar name, Cmd+Tab, Dock). Only the smoke/e2e runs opt out via BOATHOUSE_NO_FOCUS. */
export function applyActivationPolicy(app: { setActivationPolicy(p: 'regular' | 'accessory'): void }, env: NodeJS.ProcessEnv, platform: string): void {
  if (platform !== 'darwin') return
  app.setActivationPolicy(env.BOATHOUSE_NO_FOCUS ? 'accessory' : 'regular')
}
