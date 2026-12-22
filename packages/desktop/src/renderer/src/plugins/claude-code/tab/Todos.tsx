import './plan.css'
import { useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { Collapse } from '../../../components/entries/Collapse'
import { visible } from './clean'
import { todoHead, type Todo } from './model'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'

/** The engine's todo or plan progress as one compact line above the composer (T3's style) that opens into the checklist. Updates as the engine rewrites it. `idle` = nothing is running, so an item left in progress reads "Not finished" (it is never shown as done). */
export function Todos({ todos, idle = false }: { todos: Todo[]; idle?: boolean }) {
  const [open, setOpen] = useState(false)
  if (!todos.length) return null
  const { done, total, current, unfinished, allDone } = todoHead(todos, idle)
  return (
    <div className="ct-todos" data-testid="ct-todos" data-idle={unfinished ? '' : undefined}>
      <Button variant="ghost" size="sm" className="ct-todos-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tnum">{t('{done} of {total}', { done, total })}</span>
        <span className="truncate ct-todos-cur">{current ? (unfinished ? t('Not finished: {v0}', { v0: visible(current) }) : visible(current)) : allDone ? t('All done') : ''}</span>
        <Icon name="chevron" size={12} />
      </Button>
      <Collapse open={open} lazy>
        <ul className="ct-todos-list">
          {todos.map((t, i) => (
            <li key={i} className={t.status}>
              <span className="ct-todo-box" aria-hidden="true">{t.status === 'completed' && <Icon name="check" size={10} />}</span>
              <span className="ct-todo-text">{visible(t.content)}</span>
              <span className="sr-only">{t.status === 'completed' ? 'done' : t.status === 'in_progress' ? (idle ? tr('not finished') : tr('in progress')) : tr('to do')}</span>
            </li>
          ))}
        </ul>
      </Collapse>
    </div>
  )
}

