// ChatGPT workspace limits (T3 providers-58): a ChatGPT Business admin caps how much of the plan other apps may use, and only the admin can raise it.
// Codex reports it as a usage-limit failure whose code or text names the workspace; Tabs says so in one line and offers a request to send the admin.

/** The code and the sentence Codex (through ChatGPT sharing) uses for the workspace cap; either is enough. */
const WORKSPACE_LIMIT = /subscription_sharing_workplace_individual_usage_limit_exceeded|workspace'?s limit for using (?:your )?ChatGPT/i
export const isChatGptWorkspaceLimit = (text: string | null | undefined): boolean => !!text && WORKSPACE_LIMIT.test(text)

/** The one line a session stores for it: short, with "usage limit" in it (the limit policy reads that) and no reset time, because the admin sets one. */
export const CHATGPT_WORKSPACE_LIMIT_LINE = "Codex usage limit reached. Your workspace's limit for using ChatGPT in other apps was reached."

/** OpenAI's partner guidelines fix this wording; the owner sends it to the admin themselves. Tabs fills in the app name and what it knows of the workspace (plan, when it hit the limit). */
export function chatGptAdminRequest(o: { plan?: string; at?: number } = {}): string {
  const details = [o.plan ? `ChatGPT plan: ${o.plan}` : '', o.at && Number.isFinite(o.at) ? `limit reached ${new Date(o.at).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''].filter(Boolean).join('; ')
  return `I've reached the limit for using my ChatGPT plan in Tabs. Could you increase our workspace's usage limits so I can continue?\n\nGo to admin.openai.com → Workspace → Usage limits.${details ? `\n\n(${details})` : ''}\n\nThank you!`
}
