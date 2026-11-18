import { MISSION_LIMITS, MISSION_STEP_EFFECTS } from '@boathouse/protocol'
import { S, type ToolDef } from '../../tools/types.js'
import { recordCheck, recordDraft, recordStepDone } from './runner.js'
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
  },
  required: ['title', 'brief', 'assignee', 'dependsOn', 'expect', 'effects'],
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
    properties: { summary: S('What you did and found, a few sentences'), files: { type: 'array', items: { type: 'string' }, description: 'Paths of the files you produced; [] for none' } },
    required: ['summary', 'files'],
    parentOnly: true,
    endsTurn: true,
    when: (ctx, _a, session) => { const hit = session ? missionOfSession(ctx, session) : undefined; return hit?.step?.status === 'running' },
    summary: (i) => `Finish the mission step: ${String(i.summary ?? '').slice(0, 80)}`,
    run: async (i, c) => recordStepDone(c.ctx, c.t.mSessionId, i),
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
