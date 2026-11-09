/** Copy for the everyday settings screen. Dev mode does not use these. */
export const PLAIN = {
  devSection: 'Advanced',
  devLabel: 'Dev mode',
  devHint: 'Show technical detail: tool calls, logs and internal settings.',
  notifyHint: 'A ping on your phone when something needs you.',
  morningLabel: 'Morning note',
  morningHint: 'A short note each morning about your day.',
  /** One sentence under each everyday settings section. Dev mode does not show these. */
  sectionHint: {
    general: 'Phone alerts, and more settings if you need them.',
    autonomy: 'Choose how much your bots do without asking first.',
    appearance: 'Light, dark, or the same as this computer.',
    apps: 'Accounts and features you can turn on.',
    devices: 'Pair a phone with this computer.',
  },
  welcomeTitle: 'Welcome',
  welcomeBody: 'Hold the microphone and say what you need.',
  welcomeAction: 'Got it',
} as const

/** Step id owned by the Tailscale onboarding work. Plain mode never shows it. */
export const TAILSCALE_STEP = 'tailscale'
