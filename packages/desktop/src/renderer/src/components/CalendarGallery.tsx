import { useEffect, useState } from 'react'
import { calRenderers } from '../plugins/google/cal'
import { loadWidgets, reviews, widgetsReady } from '../widgets/registry'
import { ApprovalCardView } from './entries/ApprovalCardView'
import { localZone } from '../lib/timeFormat'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const at = (base: Date, dayOffset: number, h: number, m = 0) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, h, m).toISOString()
const ev = (id: string, title: string, d: number, h: number, m: number, mins: number, color: string, calendar: string, base: Date) =>
  ({ id, title, start: at(base, d, h, m), end: at(base, d, h, m + mins), allDay: false, color, calendar })

/** Dev-only (`#calendar`): the day grid, the week grid and a create approval with a conflict, from mock data, for the screenshot hook. */
export function CalendarGallery() {
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  if (!on) return null
  const now = new Date()
  const tz = localZone()
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
  const ME = '#4a8cf7', WORK = '#e8623c', FAM = '#27a56b'
  const today = (base: Date) => [
    ev('1', 'Standup', 0, 10, 0, 30, WORK, 'Work', base), ev('2', 'Design review', 0, 10, 15, 60, WORK, 'Work', base), ev('3', 'Lunch with Sam', 0, 12, 30, 60, ME, 'Me', base),
    ev('4', 'Dentist', 0, 15, 0, 45, FAM, 'Family', base), ev('5', 'Gym', 0, 18, 0, 60, ME, 'Me', base),
    { id: '6', title: 'Mum visiting', start: ymd(base), end: ymd(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1)), allDay: true, color: FAM, calendar: 'Family' },
  ]
  const dayEvents = today(now)
  const days = Array.from({ length: 7 }, (_, i) => ymd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i)))
  const weekEvents = days.flatMap((_, i) => [
    ev(`w${i}a`, i % 2 ? 'Planning' : 'Standup', i, 9, 30, 30, WORK, 'Work', mon), ev(`w${i}b`, i === 2 ? 'Offsite' : 'Focus time', i, 13, 0, i === 2 ? 180 : 90, i === 2 ? FAM : ME, i === 2 ? 'Family' : 'Me', mon),
    ...(i === 3 ? [ev('w3c', '1:1 Alex', 3, 13, 30, 60, WORK, 'Work', mon)] : []),
  ])
  const Agenda = calRenderers['google.agenda']!
  const act = async () => true
  const review = {
    mode: 'create', tz, date: ymd(now),
    proposed: { title: 'Roadmap sync', start: at(now, 0, 10, 0), end: at(now, 0, 10, 45), allDay: false, attendees: ['sam@example.com', 'priya@example.com'], location: 'Room 4', calendarId: 'me', meet: true },
    events: dayEvents,
    calendars: [{ id: 'me', name: 'Me' }, { id: 'work', name: 'Work' }, { id: 'fam', name: 'Family' }], locked: {},
  }
  return (
    <div className="cal-gallery">
      <section id="cal-day"><Agenda data={{ date: ymd(now), tz, events: dayEvents }} state="active" createdAt={Date.now()} act={act} /></section>
      <section id="cal-week"><Agenda data={{ date: days[0], tz, view: 'week', days, events: weekEvents }} state="active" createdAt={Date.now()} act={act} /></section>
      <section id="cal-approval">
        <ApprovalCardView dev={false} reviews={reviews} approval={{ kind: 'approval', approvalId: 'mock', toolUseId: 'mock', surface: 'outbound', title: 'Create calendar event', summary: 'Create event "Roadmap sync" with sam@example.com, priya@example.com', detail: '{\n  "title": "Roadmap sync"\n}', status: 'pending', review: { type: 'google.eventReview', data: review } }} />
      </section>
    </div>
  )
}
