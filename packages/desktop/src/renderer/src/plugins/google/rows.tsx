import { WidgetCard } from '../../components/entries/WidgetCard'
import type { EntryRowProps } from '../rows'

/** The RSVP card in the transcript: exactly what EntryView rendered for google.event before the registry. */
const EventRow = ({ entry }: EntryRowProps) => <WidgetCard entry={entry} />

export const entryRows = { 'google.event': EventRow }
