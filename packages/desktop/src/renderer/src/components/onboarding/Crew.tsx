import { MATE_COLORS } from '@boathouse/protocol'
import { botStyle } from '../../lib/botColor'
import { COLORS } from '../../lib/bean'
import { Field } from '../../ui'
import { Crewmate } from '../crewmate'
import { NAME_MAX, ROLE_MAX, botNameOk, type BotDraft } from './bot'
import { crewLine, type Starter } from './starters'
import { ObHead } from './Head'

const PALETTE = Object.entries(COLORS)

/** First Bot: six starter characters to toggle (the chosen ones hop and look happy), or the custom path behind "Build my own". */
export function Crew({ starters, sel, toggle, custom, bot, set, made, failed }: {
  starters: Starter[]; sel: string[]; toggle(id: string): void; custom: boolean
  bot: BotDraft; set(b: BotDraft): void; made: string | null; failed: string[]
}) {
  const names = starters.filter((s) => sel.includes(s.id)).map((s) => s.name)
  if (custom) {
    const nameBad = bot.name.trim() !== '' && !botNameOk(bot.name)
    return (
      <>
        <ObHead mood="idle" headline="Build your own" line={made ? `${made} is ready.` : 'Give it a name, a color and one job.'} />
        <div className="ob-custom">
          <Field label="Name" error={nameBad ? `At most ${NAME_MAX} characters` : undefined}>{(id) => <input id={id} autoFocus maxLength={NAME_MAX + 10} value={bot.name} onChange={(e) => set({ ...bot, name: e.target.value })} />}</Field>
          <Field label="Color">
            <div className="ob-swatches" role="radiogroup" aria-label="Color">
              {PALETTE.map(([n, hex]) => <button key={n} type="button" role="radio" aria-checked={bot.color === hex} aria-label={n} title={n} className={bot.color === hex ? 'on' : ''} style={{ background: hex }} onClick={() => set({ ...bot, color: hex })} />)}
            </div>
          </Field>
          <Field label="What should it help with? (optional)">{(id) => <input id={id} maxLength={ROLE_MAX} placeholder="Keep my inbox and calendar in order" value={bot.role} onChange={(e) => set({ ...bot, role: e.target.value })} />}</Field>
        </div>
      </>
    )
  }
  return (
    <>
      <ObHead mood={sel.length ? 'happy' : 'idle'} headline="Who else is in the boat?" line="I stay as your general Bot. Pick a few starters, each with one job. Rename or recolor any of them later." />
      <div className="ob-crewgrid">
        {starters.map((b) => {
          const on = sel.includes(b.id), hex = MATE_COLORS[b.color]
          return (
            <button key={b.id} type="button" aria-pressed={on} className={failed.includes(b.id) ? 'ob-crew bad' : 'ob-crew'} style={botStyle(hex)} onClick={() => toggle(b.id)}>
              <span className={on ? 'ob-crew-art hop ob-anim' : 'ob-crew-art'}><Crewmate shape={b.shape} color={b.color} mood={on ? 'happy' : 'idle'} size={80} seed={b.seed} track={false} label={`${b.name}, ${b.role}`} /></span>
              <span className="ob-crew-text">
                <span className="ob-crew-name"><strong>{b.name}</strong><span className="ob-role">{b.role}</span></span>
                <span className="ob-crew-job">{b.job}</span>
              </span>
              <span className="ob-tick" aria-hidden="true">{on && <svg width="14" height="14" viewBox="0 0 14 14"><polygon points="1,7.5 3,5.5 5.5,8 11,2 13,4 5.5,12" fill="currentColor" /></svg>}</span>
            </button>
          )
        })}
      </div>
      <p className="ob-foot-note" role="status">{crewLine(names)}</p>
    </>
  )
}
