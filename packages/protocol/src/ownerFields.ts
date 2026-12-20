// One list per surface of the fields only the owner (the home device) may write. The HTTP routes (a paired device is refused) and the plugin scope guard (a scoped plugin throws) both import these, so the two cannot drift apart.

/**
 * Top-level Settings keys a paired device may not change and a scoped plugin may not write. The 'capabilities' key is also here: engines change only through /api/capabilities.
 * A built-in plugin that must write one goes through rawCtx(ctx) or the per-plugin allow in SETTINGS_PLUGIN_ALLOW.
 */
export const SETTINGS_OWNER_FIELDS = [
  'halted', 'autonomy', 'autonomyOverride', 'approvalModes', 'toolPolicy', 'trustedDomains', 'autoReview', 'disabledPlugins', 'capabilities', 'agentBox', 'runOn',
  'customProviders', 'allowUnsignedPlugins', 'workflowsEnabled', 'pluginCatalog', 'allowWebhooks', 'holdWebhooks', 'routineGateScripts', 'agentSchedules',
  'instanceName', 'modelOverrides', 'usageConfig', 'usageSources', 'reviewerModel', 'fallbackModel',
] as const

/** Nested owner-only Settings keys ('parent.child'): the loop prompt and its round/subagent budgets, and the assistant's danger and decide switches. */
export const SETTINGS_OWNER_SUBFIELDS = [
  'loop.profile', 'loop.globalInstructions', 'loop.maxRounds', 'loop.subagentMaxConcurrent', 'loop.subagentMaxRounds',
  'assistant.danger', 'assistant.decide',
] as const

/** A plugin that may write an otherwise owner-only Settings key, because it does so from an owner-only route. */
export const SETTINGS_PLUGIN_ALLOW: Readonly<Record<string, readonly string[]>> = { packages: ['pluginCatalog'] }

/** Agent fields a paired device reads but never writes, and a scoped plugin may not write (autonomy, grants, skills, which engine/computer/plugins a Bot runs with). */
export const AGENT_OWNER_FIELDS = [
  'skills', 'skipPermissions', 'autoMode', 'allowTools', 'approvalModes', 'autonomy', 'autonomyOverride', 'agentBox', 'runOn', 'plugins', 'codeRunsOn', 'codingEngine', 'codingModel',
] as const
