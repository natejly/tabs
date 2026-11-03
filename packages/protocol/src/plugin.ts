/** What a plugin's Ctx may expose (docs/research/plugin-architecture-refactor-1102.md §3). Never includes a settings:safety capability: safety keys are owner-only. */
export type Capability =
  | 'net' | 'net:google' | 'host_shell' | 'box' | 'fs:files' | 'fs:dataRoot'
  | 'credentials' | 'vault:resolve' | 'db:own' | 'inbox' | 'triggers'
  | 'threads' | 'loop:runTurn' | 'settings:own'
