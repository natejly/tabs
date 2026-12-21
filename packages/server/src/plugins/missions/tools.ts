import { MISSION_LIMITS, MISSION_STEP_EFFECTS, MISSION_STEP_MODES } from '@boathouse/protocol'
import { S, type ToolDef } from '../../tools/types.js'
import { recordAsk, recordCheck, recordDraft, recordStepDone } from './runner.js'
import { missionOfSession } from './store.js'

// Every parameter is required: a strict tool must add no optional ones (the budget is 24 of 24), and these are offered only in their mission session.
const stepItem = {
  type: 'object',
  properties: {
    title: S(`Short name, at most ${MISSION_LIMITS.stepTitle} characters`),
    brief: S('What to do, self-contained: the Bot sees only this and earlier outputs'),
    assignee: S('Crew member name'),
    dependsOn: { type: 'array', items: { type: 'string' }, description: 'Titles or ids of steps that must finish first; [] for none' },
    expect: S('Expected output, e.g. "shortlist.md with 10 rows"'),
    effects: { type: 'array', items: { type: 'string', enum: MISSION_STEP_EFFECTS }, description: 'send, spend or delete when the step does any of them; [] otherwise' },
    returns: { type: 'array', items: { type: 'string' }, description: 'Typed values later steps need, as "name:type" with type string, number or boolean, e.g. "pr_count:number"; [] for none' },
    workspace: S('Absolute directory the step works in; "" for none'),
    mode: { type: 'string', enum: MISSION_STEP_MODES, description: '"read_only" when the step only reads; "ask" otherwise. "auto_accept_edits" (needs a workspace) and "full_access" are only requests: the owner gets a card and decides' },
    environment: S('Name of a linked computer (Your computers) to run the step on; "" for this one'),
    issue: S('An issue address whose title and body the step should work from (shown to it as untrusted text); "" for none'),
    waitForPr: S('A GitHub pull request URL: the step then needs no Bot and waits on that pull request; "" for a normal step'),
    waitUntil: { type: 'string', enum: ['merged', 'checks'], description: 'With waitForPr: "merged" is done when it merges, "checks" when its checks pass or fail; "merged" otherwise' },
    baseRef: S('With a workspace that is a git repository: the branch the step\'s own new worktree starts from; "" to work in the directory itself'),
    model: S('Model for this step only, e.g. a cheaper one for reading; "" for the Bot\'s own'),
    timeoutMinutes: { type: 'number', description: 'Minutes the step may run before it fails, 1 to 1440; 0 for no limit' },
  },
  required: ['title', 'brief', 'assignee', 'dependsOn', 'expect', 'effects', 'returns', 'workspace', 'mode', 'environment', 'issue', 'waitForPr', 'waitUntil', 'baseRef', 'model', 'timeoutMinutes'],
}

const lead = (kinds: string[]) => (ctx: Parameters<NonNullable<ToolDef['when']>>[0], _agent: unknown, session?: string): boolean => {
  const hit = session ? missionOfSession(ctx, session) : undefined
  return !!hit?.lead && !!hit.m.wakes.pending && kinds.includes(hit.m.wakes.pending)
}

export const missionTools: ToolDef[] = [
  {
    name: 'mission_plan',
    description: `Your answer when asked to plan or replan a crew mission: the steps, as a proposal the owner approves. Nothing runs until they do. At most ${MISSION_LIMITS.steps} steps. Call it once.`,
    properties: { reason: S('One sentence: why this plan, or what changed'), steps: { type: 'array', items: stepItem, description: 'The steps in order' } },
    required: ['reason', 'steps'],
    parentOnly: true,
    endsTurn: true,
    when: lead(['draft', 'replan']),
    summary: (i) => `Propose a mission plan: ${String(i.reason ?? '').slice(0, 80)}`,
    run: async (i, c) => recordDraft(c.ctx, c.t.mSessionId, i),
  },
  {
    name: 'mission_step_done',
    description: 'Call this when your mission step is finished: a short summary of what you did and the files you produced. The next steps read it as data. Call it once, at the end.',
    properties: { summary: S('What you did and found, a few sentences'), files: { type: 'array', items: { type: 'string' }, description: 'Paths of the files you produced; [] for none' }, values: S('JSON object with the typed values this step must return (see the step brief); "{}" when none are required') },
    required: ['summary', 'files', 'values'],
    parentOnly: true,
    endsTurn: true,
    when: (ctx, _a, session) => { const hit = session ? missionOfSession(ctx, session) : undefined; return hit?.step?.status === 'running' },
    summary: (i) => `Finish the mission step: ${String(i.summary ?? '').slice(0, 80)}`,
    run: async (i, c) => recordStepDone(c.ctx, c.t.mSessionId, i),
  },
  {
    name: 'mission_ask',
    description: 'Ask the owner a multiple-choice question when your step cannot go on without a decision. Your turn ends; the step restarts with the answer, or with a note to use your own judgement if no answer comes in time or the owner withdraws it.',
    properties: {
      question: S('The question, one sentence'),
      kind: S('A short tag for the kind of question, e.g. "approval" or "choice"'),
      options: { type: 'array', items: { type: 'object', properties: { label: S('Short choice'), description: S('One line on what it means; "" for none'), requireReason: { type: 'boolean', description: 'The owner must type a reason with this choice' } }, required: ['label', 'description', 'requireReason'] }, description: '2 to 6 choices' },
      timeoutMinutes: { type: 'number', description: 'Minutes to wait, 1 to 1440' },
    },
    required: ['question', 'kind', 'options', 'timeoutMinutes'],
    parentOnly: true,
    endsTurn: true,
    when: (ctx, _a, session) => { const hit = session ? missionOfSession(ctx, session) : undefined; return hit?.step?.status === 'running' && !hit.step.waitMerged },
    summary: (i) => `Ask the owner: ${String(i.question ?? '').slice(0, 80)}`,
    run: async (i, c) => recordAsk(c.ctx, c.t.mSessionId, i),
  },
  {
    name: 'mission_check_done',
    description: 'Your answer when asked whether the mission goal is met: true only if the evidence for "Done when" exists, and name the output file or recorded approval that shows it. The owner confirms.',
    properties: { met: { type: 'boolean', description: 'Is the "Done when" condition met?' }, evidence: S('The output file or approval that shows it, or what is missing') },
    required: ['met', 'evidence'],
    parentOnly: true,
    endsTurn: true,
    when: lead(['check']),
    summary: (i) => `Check the mission goal: ${i.met === true ? 'met' : 'not met'}`,
    run: async (i, c) => recordCheck(c.ctx, c.t.mSessionId, i),
  },
]
