import type { Meeting, MeetingSegment, MeetingSetup } from '@boathouse/protocol'

// #mock fixtures for screenshots: no server, no devices.
export const MOCK_SETUP: MeetingSetup = {
  transcriber: { ready: true },
  providers: [
    { id: 'sck', label: 'macOS system audio', platforms: ['darwin'], available: false, reason: 'Needs the Boathouse audio helper' },
    { id: 'loopback', label: 'Windows loopback', platforms: ['win32'], available: false, reason: 'Not built yet' },
    { id: 'pipewire', label: 'Linux PipeWire', platforms: ['linux'], available: false, reason: 'Not built yet' },
    { id: 'device', label: 'Virtual audio device', available: true },
    { id: 'mic', label: 'Microphone only', available: true },
  ],
  resolved: 'mic',
}
export const MOCK_DEVICES = [{ id: 'm1', label: 'MacBook Pro Microphone' }, { id: 'm2', label: 'BlackHole 2ch' }]
export const MOCK_MEETING: Meeting = {
  id: 'mock-meeting', agentId: '', title: 'Weekly sync', state: 'recording', startedAt: Date.now() - (12 * 60 + 3) * 1000,
  notes: '- Launch date: Sam says the 14th\n- Pricing: keep the free tier\n- ', tracks: { me: true, them: 'device' },
}
const seg = (seq: number, t0: number, track: 'me' | 'them', text: string): MeetingSegment => ({ id: `mock-meeting:${track}:${seq}`, meetingId: 'mock-meeting', track, seq, t0, text })
export const MOCK_SEGMENTS: MeetingSegment[] = [
  seg(0, 0, 'them', 'Okay, let us start with the launch date.'),
  seg(0, 6_000, 'me', 'Sam, are we still on for the fourteenth?'),
  seg(1, 31_000, 'them', 'Yes, the fourteenth works if design signs off by Friday.'),
  seg(1, 42_000, 'me', 'Good. And we keep the free tier as it is.'),
]
