import { HttpError } from '../../util.js'

/** What a Bot reads when its computer is off. Only the owner can start it (gate.ts). */
export const OFF = "The Bot's computer is off, and only the owner can start it: they press \"Start the computer\" or ask for it in this chat (\"start the computer\"). Do not try to start it or keep retrying. Meanwhile use what works without it: python_run, the file tools, web search."

/** Thrown by every path that would have to create, start or pull a computer without the owner asking. */
export class ComputerOff extends HttpError {
  constructor(message: string = OFF) { super(409, message) }
}
