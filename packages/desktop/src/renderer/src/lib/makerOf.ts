export type Maker = 'claude' | 'openai' | 'google' | 'xai' | 'meta' | 'mistral' | 'deepseek' | 'alibaba' | 'moonshot' | 'zhipu' | 'minimax' | 'nvidia' | 'microsoft' | 'cohere'

// First match wins. Matches the model's maker, never the route that serves it.
const RULES: [RegExp, Maker][] = [
  [/claude|anthropic/, 'claude'],
  [/(^|[^a-z0-9])(gpt|chatgpt|codex|o[134])(?![a-z])|openai/, 'openai'],
  [/gemini|gemma/, 'google'],
  [/grok/, 'xai'],
  [/llama/, 'meta'],
  [/mistral|codestral|mixtral|ministral|pixtral/, 'mistral'],
  [/deepseek/, 'deepseek'],
  [/qwen|qwq/, 'alibaba'],
  [/kimi|moonshot/, 'moonshot'],
  [/glm|zhipu/, 'zhipu'],
  [/minimax/, 'minimax'],
  [/nemotron/, 'nvidia'],
  [/(^|[^a-z0-9])phi-?\d/, 'microsoft'],
  [/command-?[ra](?![a-z])/, 'cohere'],
]

/** Maker of a model from its id (`openai:gpt-6`, `fireworks:accounts/fireworks/models/llama-v3p3-70b`) or its label. Undefined when unknown. */
export function makerOf(model: string | undefined): Maker | undefined {
  const s = (model ?? '').toLowerCase().replace(/^[a-z-]+:/, '')
  return RULES.find(([re]) => re.test(s))?.[1]
}

/** The maker behind a coding session's chip: its model's, else its engine's (a session on the engine's default model has no model id). */
export function sessionMaker(model: string | undefined, engine: string | undefined): Maker | undefined {
  return makerOf(model) ?? (engine === 'codex' ? 'openai' : engine === 'claude-code' ? 'claude' : undefined)
}
