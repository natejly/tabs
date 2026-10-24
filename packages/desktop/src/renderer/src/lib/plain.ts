/** Copy for the everyday settings screen. Tweaker mode does not use these. */
export const PLAIN = {
  tweakerSection: 'Advanced',
  tweakerLabel: 'Tweaker mode',
  tweakerHint: 'Extra settings, if someone is helping you.',
  notifyHint: 'A ping on your phone when something needs you.',
  morningLabel: 'Morning note',
  morningHint: 'A short note each morning about your day.',
  welcomeTitle: 'Welcome',
  welcomeBody: 'Hold the microphone and say what you need.',
  welcomeAction: 'Got it',
  micLabel: 'Microphone. Hold fn to talk, or click to keep talking.',
  handsOff: 'Turn off hands-free voice',
} as const

/** Step id owned by the Tailscale onboarding work. Plain mode never shows it. */
export const TAILSCALE_STEP = 'tailscale'
