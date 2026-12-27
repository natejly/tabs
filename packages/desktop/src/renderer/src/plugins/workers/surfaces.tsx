import { useMemo, type FC } from 'react'
import { api } from '../../api'
import { BackgroundWork } from '../../components/BackgroundWork'
import { modelLine, useProviders } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { openItem } from '../../lib/stage'
import { runsOf, workerItems, workerRuns } from './items'

function WorkerRow({ agentId, sessionId }: { agentId: string; sessionId: string }) {
  const { tasks, devMode } = useApp()
  const { list } = useProviders()
  const runs = useMemo(() => workerRuns(tasks, agentId, sessionId), [tasks, agentId, sessionId])
  const items = useMemo(() => workerItems(runs, { model: (m) => modelLine(list, m).split(' \u00b7 ')[0]!, dev: devMode }), [runs, list, devMode])
  return (
    <BackgroundWork
      items={items}
      onStop={(id) => Promise.all(runsOf(runs, id).map((k) => api.cancelTask(k.id, { agentId, sessionId })))}
      onOpen={(i) => openItem({ kind: 'subagent', ref: runsOf(runs, i.id)[0]?.id ?? i.id, botId: agentId, title: i.label })}
      log={devMode ? (i) => api.taskLog(runsOf(runs, i.id)[0]?.id ?? i.id).then((r) => r.tail) : undefined}
    />
  )
}

type Props = { agentId?: string; thread?: { sessionId: string } }
const Row: FC<Props> = ({ agentId, thread }) => (agentId && thread ? <WorkerRow key={`${agentId}:${thread.sessionId}`} agentId={agentId} sessionId={thread.sessionId} /> : null)
export const panels: Record<string, FC<Props>> = { row: Row, foot: Row }
