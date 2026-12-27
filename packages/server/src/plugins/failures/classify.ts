// What went wrong, in words the owner can act on, and whether running it again is safe. Pure.
import { isTransient, isUsageLimit } from '../claude-code/retry.js'

export type Cause = 'transient' | 'rate_limited' | 'limit' | 'auth' | 'config' | 'denied' | 'refused' | 'cutoff' | 'stuck' | 'provider' | 'interrupted' | 'killed' | 'exit' | 'unknown'

/**
 * `auto`: only the model call failed and it is the kind of failure that passes, so Tabs may run it again by itself.
 * `owner`: running it again is safe but only helps once the owner changed something, so it waits for their tap.
 * `never`: the owner (or a rule) said no, or it would end the same way. Nothing is run again.
 */
export type RetryRule = 'auto' | 'owner' | 'never'

export interface Diagnosis {
  cause: Cause
  /** A few words for the title. */
  label: string
  /** One sentence: the cause. */
  why: string
  /** One sentence: what happens or what to do next. */
  next: string
  retry: RetryRule
  /** An in-app link that fixes it (`settings:models`). */
  navigate?: string
}

const D: Record<Cause, Omit<Diagnosis, 'cause'>> = {
  transient: { label: 'the model provider had a problem', why: 'The model provider was overloaded or the connection dropped.', next: 'This usually passes on its own.', retry: 'auto' },
  rate_limited: { label: 'the model provider is rate limiting', why: 'The model provider is rate limiting requests.', next: 'It clears after a short wait.', retry: 'auto' },
  limit: { label: 'the plan is out of usage', why: 'The model plan ran out of usage.', next: 'Try again after it resets, or pick another model in Settings.', retry: 'owner', navigate: 'settings:models' },
  auth: { label: 'the model sign-in was rejected', why: 'The model provider rejected the sign-in or API key.', next: 'Sign in again in Settings, then try again.', retry: 'owner', navigate: 'settings:models' },
  config: { label: 'a model setting is missing', why: 'A model setting is missing or wrong.', next: 'Fix it in Settings, then try again.', retry: 'owner', navigate: 'settings:models' },
  denied: { label: 'it was not allowed', why: 'A step was declined or blocked by a rule.', next: 'Nothing is run again. Tell the Bot what to do instead.', retry: 'never' },
  refused: { label: 'the model declined', why: 'The model declined the request.', next: 'Nothing is run again. Reword the request or try another model.', retry: 'never' },
  cutoff: { label: 'the reply was cut off', why: 'The reply hit the length limit and was cut off.', next: 'Ask the Bot to continue.', retry: 'never' },
  stuck: { label: 'it stopped making progress', why: 'The Bot was stopped because it kept repeating itself or ran out of steps.', next: 'Nothing is run again. Tell it what to change.', retry: 'never' },
  provider: { label: 'the model provider returned an error', why: 'The model provider refused the request.', next: 'Try again, or pick another model if it keeps failing.', retry: 'owner' },
  interrupted: { label: 'a restart interrupted it', why: 'The app restarted while it was running.', next: 'Have the Bot check what was done before running it again.', retry: 'owner' },
  killed: { label: 'the process was killed', why: 'The process was killed before it finished.', next: 'Have the Bot check what was done before running it again.', retry: 'owner' },
  exit: { label: 'it ended with an error', why: 'It ended with an error.', next: 'Have the Bot read the log and fix the cause or try another way.', retry: 'owner' },
  unknown: { label: 'something went wrong', why: 'Something went wrong inside Tabs.', next: 'Try again. If it keeps failing, send the message again or start a fresh chat.', retry: 'owner' },
}
export const diagnosisOf = (cause: Cause): Diagnosis => ({ cause, ...D[cause] })

const TURN_CODES: Record<string, Cause> = {
  overloaded: 'transient', network: 'transient', timeout: 'transient', rate_limited: 'rate_limited',
  auth: 'auth', config: 'config', needs_unattended_model: 'config',
  refusal: 'refused', max_tokens: 'cutoff', api_error: 'provider', internal: 'unknown',
}

/** A turn's error card: its code decides; an unknown code is never retried on its own. */
export function diagnoseTurn(code: string | undefined, message: string): Diagnosis {
  const c = (code ?? '').toLowerCase()
  if (TURN_CODES[c]) return diagnosisOf(TURN_CODES[c]!)
  if (/denial|denied|declin|approval|expired/.test(c)) return diagnosisOf('denied')
  if (/loop|stuck|round|repeat|alternat|cap|nudge|empty/.test(c)) return diagnosisOf('stuck')
  if (/limit|plan|usage|quota/.test(c) || isUsageLimit(message)) return diagnosisOf('limit')
  return diagnosisOf('unknown')
}

const DENIED = /\b(denied|declined|not approved|not allowed|blocked by|permission)\b/i
/** Tabs' own words for how a command ended (tasks.ts), at the start of the report: the rest is output. */
const RESTARTED = /^(server restarted|process was gone after restart)/
const KILLED = /^(Process was killed|Process ended without an exit status)/
const AUTH = /\b(401|unauthori[sz]ed|api key|sign.?in (was )?rejected|not logged in|please log in)\b/i

/** What failed: a coding session, a worker (another run of the model), or a job that ran a command. */
export type Ran = 'coding' | 'subagent' | 'job'

/**
 * A background job or coding session that failed, from what it reported. Order matters: a refusal or a used-up plan is never read as a passing provider error.
 * Only a coding session and a worker call a model, so only their report is read for its errors: a 401, 429, 502 or "permission denied" in a command's output is
 * the command's own (npm, git, curl). Only a coding session may be run again after a provider error; anything else may have sent or changed something first.
 */
export function diagnoseTask(result: string | undefined, exitCode: number | null | undefined, ran: Ran): Diagnosis {
  const d = diagnosisOf('exit')
  const exit = typeof exitCode === 'number' && exitCode !== 0 ? { ...d, why: `It ended with an error (exit code ${exitCode}).` } : d
  if (ran === 'job') return RESTARTED.test(result ?? '') ? diagnosisOf('interrupted') : KILLED.test(result ?? '') ? diagnosisOf('killed') : exit
  const r = ran === 'subagent' ? (result ?? '').split(' What is done: ')[0]! : result ?? '' // a worker stopped early reports its own work after this: not an error
  if (DENIED.test(r)) return diagnosisOf('denied')
  if (isUsageLimit(r)) return diagnosisOf('limit')
  if (AUTH.test(r)) return diagnosisOf('auth')
  if (/server restarted|after restart|interrupted by (a )?restart/i.test(r)) return diagnosisOf('interrupted')
  if (isTransient(r) || /provider kept failing/i.test(r)) return ran === 'coding' ? diagnosisOf('transient') : { ...diagnosisOf('transient'), next: 'Have the Bot check what was done before running it again.', retry: 'owner' }
  if (/killed|SIGKILL|SIGTERM|without an exit status/i.test(r)) return diagnosisOf('killed')
  return exit
}
