/**
 * Keys only the owner's home device may change. One list for both layers: the HTTP routes refuse them from a paired device
 * (server/src/http.ts) and the plugin scope guard refuses them from a scoped plugin (server/src/plugins/scope.ts).
 */

/** Top-level Settings keys: trust, spend, model routing and who may run what. */
export const OWNER_SETTINGS_KEYS = [
  'customProviders', 'trustedDomains', 'toolPolicy', 'approvalModes', 'autonomy', 'autonomyOverride', 'halted', 'autoReview', 'disabledPlugins',
  'allowUnsignedPlugins', 'workflowsEnabled', 'pluginCatalog', 'allowWebhooks', 'holdWebhooks', 'autoUpdateProviders', 'providerUpdateChecks', 'routineGateScripts', 'agentSchedules', 'agentBox', 'runOn',
  'instanceName', 'modelOverrides', 'usageConfig', 'usageSources', 'reviewerModel', 'fallbackModel',
] as const
/** Owner-only members of `settings.loop` (the prompt, and the round and subagent budgets). */
export const OWNER_LOOP_KEYS = ['profile', 'globalInstructions', 'maxRounds', 'subagentMaxConcurrent', 'subagentMaxRounds'] as const
/** Owner-only members of `settings.assistant`. */
export const OWNER_ASSISTANT_KEYS = ['danger', 'decide'] as const

/** Bot fields that decide what the Bot may do without asking (autonomy, grants, where it runs). A plugin never writes these either. */
export const OWNER_AGENT_TRUST_FIELDS = ['skipPermissions', 'autoMode', 'allowTools', 'approvalModes', 'autonomy', 'autonomyOverride', 'agentBox', 'runOn', 'skills'] as const
/** Bot fields a paired device cannot change but plugins legitimately migrate (which plugins, engine and computer a Bot uses). */
export const OWNER_AGENT_CONFIG_FIELDS = ['plugins', 'codeRunsOn', 'codingEngine', 'codingModel'] as const
/** Every Bot field a paired device reads but never writes. */
export const OWNER_AGENT_FIELDS: readonly string[] = [...OWNER_AGENT_TRUST_FIELDS, ...OWNER_AGENT_CONFIG_FIELDS]
