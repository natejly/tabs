import './plan.css'
import { useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { Collapse } from '../../../components/entries/Collapse'
import { visible } from './clean'
import { todoSummary, type Todo } from './model'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'

/** The engine's todo or plan progress as one compact line above the composer (T3's style) that opens into the checklist. Updates as the engine rewrites it. */
export function Todos({ todos }: { todos: Todo[] }) {
  const [open, setOpen] = useState(false)
  if (!todos.length) return null
  const { done, total, current } = todoSummary(todos)
  return (
    <div className="ct-todos" data-testid="ct-todos">
      <Button variant="ghost" size="sm" className="ct-todos-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tnum">{t('{done} of {total}', { done, total })}</span>
        <span className="truncate ct-todos-cur">{current ? visible(current) : done === total ? t('All done') : ''}</span>
        <Icon name="chevron" size={12} />
      </Button>
      <Collapse open={open} lazy>
        <ul className="ct-todos-list">
          {todos.map((t, i) => (
            <li key={i} className={t.status}>
              <span className="ct-todo-box" aria-hidden="true">{t.status === 'completed' && <Icon name="check" size={10} />}</span>
              <span className="ct-todo-text">{visible(t.content)}</span>
              <span className="sr-only">{t.status === 'completed' ? 'done' : t.status === 'in_progress' ? tr('in progress') : tr('to do')}</span>
            </li>
          ))}
        </ul>
      </Collapse>
    </div>
  )
}

