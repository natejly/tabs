/** Hosted OpenAI-compatible servers the "Other server" form can fill in. A preset only fills the address: no other code looks at the host. */
export const HOSTED_PRESETS: { id: string; label: string; url: string }[] = [
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { id: 'gemini', label: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com' },
  { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { id: 'together', label: 'Together', url: 'https://api.together.xyz/v1' },
  { id: 'custom', label: 'Custom', url: '' },
]

/** The preset that matches a saved address (Custom when none does). */
export const presetFor = (url: string): string => HOSTED_PRESETS.find((p) => p.url && p.url === url.trim().replace(/\/$/, ''))?.id ?? 'custom'

/** Picking a preset changes the address only; Custom keeps what is typed. */
export const applyPreset = (id: string, current: string): string => HOSTED_PRESETS.find((p) => p.id === id)?.url || current

/** Model ids typed with commas, spaces or new lines between them. */
export const parseModelIds = (text: string): string[] => [...new Set(text.split(/[\s,]+/).filter(Boolean))]
