import { AsyncLocalStorage } from 'node:async_hooks'

/** The chat (session id) whose run the current async call chain belongs to. Lets code that only sees an Agent (`settings.modelFor`) honour a per-chat policy without a signature change. */
export const runChat = new AsyncLocalStorage<string>()
