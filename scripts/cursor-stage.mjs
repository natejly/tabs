// What the packaged app needs for the Cursor engine (plugins/cursor-engine), shared by stage-server.mjs (staging), electron-builder.config.mjs (signing) and cursor-stage.test.mjs.
// The worker runs the SDK in its own process and resolves `@cursor/sdk` from its own folder (Resources/server/node_modules), never from the repo.
export const CURSOR_WORKER = { from: 'packages/server/src/plugins/cursor-engine/worker.mjs', to: 'server/cursor-worker.mjs' }
/** The hook command Cursor runs before every tool call (asks Boathouse over a private socket, denies on any failure). Staged beside the worker. */
export const CURSOR_HOOK = { from: 'packages/server/src/plugins/cursor-engine/hook.mjs', to: 'server/cursor-hook.mjs' }
/** npm packages staged into .stage/server/node_modules: the SDK and its darwin-arm64 optional platform package (sandbox helper, rg, tree-sitter). Versions come from packages/server/package.json. */
export const CURSOR_PACKAGES = ['@cursor/sdk', '@cursor/sdk-darwin-arm64']
/** Mach-O files in the platform package, signed with the app (paths inside Contents/Resources/server/node_modules/@cursor/sdk-darwin-arm64). */
export const CURSOR_NATIVE = ['bin/cursorsandbox', 'bin/rg', 'vendor/tree-sitter/binding.node', 'vendor/tree-sitter-bash/binding.node']
