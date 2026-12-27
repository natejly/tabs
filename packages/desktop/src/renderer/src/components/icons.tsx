const P = {
  textT: 'M3.5 4.5V3.5h9v1M8 3.5v9M6 12.5h4',
  headingH1: 'M1.5 3.5v9M7 3.5v9M1.5 8h5.5M10 6l1.7-1.2v7.7',
  headingH2: 'M1.5 3.5v9M7 3.5v9M1.5 8h5.5M10 6.5c0-1.7 3.4-1.7 3.4 0 0 1.6-3.4 3.2-3.4 6h3.4',
  headingH3: 'M1.5 3.5v9M7 3.5v9M1.5 8h5.5M10 5h3.2l-1.6 2.2c1.1 0 1.8.6 1.8 1.6 0 1.1-.9 1.8-1.9 1.8-.8 0-1.3-.3-1.6-.8',
  layers: 'M8 2 2 5.2 8 8.4l6-3.2L8 2zM2 8.2l6 3.2 6-3.2M2 11l6 3.2 6-3.2',
  undo: 'M3 6h6.5a3.5 3.5 0 0 1 0 7H6M5.5 3.5 3 6l2.5 2.5',
  tasks: 'M5.5 4h8M5.5 8h8M5.5 12h8M2 4h.01M2 8h.01M2 12h.01',
  clock: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 5v3.2l2 1.3',
  sort: 'M4 3v10M2 11l2 2 2-2M9 4h5M9 8h4M9 12h2.5',
  tune: 'M2 5h5M10 5h4M7 3v4h3V3zM2 11h2M7 11h7M4 9v4h3V9z',
  routines: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5',
  library: 'M3 2.5h7.5a2 2 0 0 1 2 2V13.5H5a2 2 0 0 1-2-2zM3 11.5a2 2 0 0 1 2-2h7.5',
  activity: 'M1.5 8h3l2-5 3 10 2-5h3',
  usage: 'M3 13V8M8 13V3M13 13V6',
  settings: 'M2.5 4h3.7M9.8 4h3.7M8 2.5v3M2.5 8h5.7M11.8 8h1.7M10 6.5v3M2.5 12h1.2M7.3 12h6.2M5.5 10.5v3',
  search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM14 14l-3.5-3.5',
  plus: 'M8 3v10M3 8h10',
  chevron: 'M6 3.5 10.5 8 6 12.5',
  arrowLeft: 'M13 8H3M7 4 3 8l4 4',
  arrowRight: 'M3 8h10M9 4l4 4-4 4',
  chevronLeft: 'M10 3.5 5.5 8 10 12.5',
  panel: 'M2.5 3h11v10h-11zM10 3v10',
  panelLeft: 'M2.5 3h11v10h-11zM6 3v10',
  wrap: 'M2.5 4h11M2.5 8h8.5a2 2 0 0 1 0 4H8M9.5 10.5 8 12l1.5 1.5M2.5 12h3',
  layoutFull: 'M2.5 3h11v10h-11zM5 5.5h6v5H5z',
  layoutChat: 'M2.5 3h11v10h-11zM5 6.5h6M5 9.5h4',
  edit: 'M10.5 2.5l3 3L5 14H2v-3zM9 4l3 3',
  newchat: 'M12.5 9v3.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1H7M11.5 2l2.5 2.5L9 9.5H6.5V7z',
  send: 'M8 13V3M3.5 7.5 8 3l4.5 4.5',
  stop: 'M4.5 4.5h7v7h-7z',
  attach: 'M13 7.5 8 12.5a3 3 0 0 1-4.2-4.2l5.2-5.2a2 2 0 0 1 2.8 2.8L6.7 11.2a1 1 0 0 1-1.4-1.4L10 5',
  mic: 'M8 10a2 2 0 0 0 2-2V4a2 2 0 0 0-4 0v4a2 2 0 0 0 2 2zM4 8a4 4 0 0 0 8 0M8 12v2',
  wave: 'M2 8v0M5 5v6M8 2.5v11M11 5v6M14 8v0',
  speaker: 'M3 6.5h2L8 4v8L5 9.5H3zM10.5 6a3 3 0 0 1 0 4M12 4.5a5 5 0 0 1 0 7',
  check: 'M3 8.5 6.5 12 13 4.5',
  x: 'M4 4l8 8M12 4l-8 8',
  minus: 'M3.5 8h9',
  ban: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM3.8 3.8l8.4 8.4',
  copy: 'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7',
  terminal: 'M2.5 3.5h11v9h-11zM5 6.5 7 8.5 5 10.5M8.5 10.5H11',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
  home: 'M2 8 8 2.5 14 8M3.5 7v6.5h3.5V10h2v3.5h3.5V7',
  globe: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12',
  brain: 'M8 13.5V3M5.5 3.5A2.5 2.5 0 0 0 3 6c0 .8.4 1.5 1 2-.6.5-1 1.2-1 2a2.5 2.5 0 0 0 2.5 2.5M10.5 3.5A2.5 2.5 0 0 1 13 6c0 .8-.4 1.5-1 2 .6.5 1 1.2 1 2a2.5 2.5 0 0 1-2.5 2.5',
  tool: 'M10 3.5a3 3 0 0 0-3.5 4L2.5 11.5l2 2 4-4a3 3 0 0 0 4-3.5L11 8 9 6z',
  chevronDown: 'M3.5 6 8 10.5 12.5 6',
  asterisk: 'M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4',
  sparkle: 'M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z',
  apps: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
  star: 'M8 2l1.8 3.8 4.2.6-3 3 .7 4.2L8 11.6 4.3 13.6l.7-4.2-3-3 4.2-.6z',
  folder: 'M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z',
  pin: 'M9.5 2.5l4 4-2 .8-2.2 2.2.4 2.5-1 1-2.5-2.5L3 13.5M9.5 2.5 8 4 5.5 4.5 5 6l5 5',
  tag: 'M2.5 2.5h5.2l6 6-5.2 5.2-6-6V2.5zM5.5 5.5h.01',
  plug: 'M6 2v3.5M10 2v3.5M4.5 5.5h7V8a3.5 3.5 0 0 1-7 0zM8 11.5V14',
  phone: 'M5 2h6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM7 12h2',
  eye: 'M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  eyeoff: 'M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM3 13 13 3',
  key: 'M5.5 10.5a3 3 0 1 1 2.1-.9L13 4.5M11 6.5l1.5 1.5M9.5 8l1.5 1.5',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2',
  fingerprint: 'M4.5 6.5a3.5 3.5 0 0 1 7 0v1.5M8 7v2.5c0 1.5.5 2.5 1.5 3.5M6 8.5c0 2 .5 3.5 1.5 4.5M10.5 9.5c0 1 .2 2 .8 3M3 10c0-1 .5-2 .5-3.5',
  place: 'M8 14S3.5 10 3.5 6.5a4.5 4.5 0 0 1 9 0C12.5 10 8 14 8 14zM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  camera: 'M2 4.5h8v7H2zM10 7.2l4-2.2v6l-4-2.2',
  image: 'M2.5 3h11v10h-11zM2.5 11l3.5-3.5 3 3 2-2 2.5 2.5M10.5 6.5h.01',
  sheet: 'M2.5 3h11v10h-11zM2.5 6.5h11M2.5 10h11M6.5 3v10',
  slides: 'M5 2.5h8.5v7H5zM2.5 5v8.5H11',
  usersGroup: 'M6 7.5a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM2 13.5c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8M10.5 3.3a2.2 2.2 0 0 1 0 4.1M12 9.9c1.2.5 2 1.6 2 3.6',
  upload: 'M8 10.5V3M5 5.8 8 3l3 2.8M3 13h10',
  arrowIn: 'M13 3.5v4.5a2 2 0 0 1-2 2H3.5M6 7 3 10l3 3',
  smile: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM5.5 9.5a3 3 0 0 0 5 0M6 6.5h.01M10 6.5h.01',
  reply: 'M6.5 3.5 2.5 7.5l4 4M2.5 7.5h6a5 5 0 0 1 5 5',
  redo: 'M9.5 3.5l4 4-4 4M13.5 7.5h-6a5 5 0 0 0-5 5',
  moreH: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  moreV: 'M8 3.5h.01M8 8h.01M8 12.5h.01',
  user: 'M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c0-2.5 2.2-4 5-4s5 1.5 5 4',
  mail: 'M2 3.5h12v9H2zM2.5 4l5.5 4.5L13.5 4',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  money: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM9.7 6c-.3-.7-1-1-1.8-1-1 0-1.7.5-1.7 1.3 0 1.9 3.6.9 3.6 2.8 0 .8-.8 1.4-1.9 1.4-.9 0-1.6-.4-1.9-1.1M8 4v1M8 11v1',
  computer: 'M2.5 3h11v7.5h-11zM6 13.5h4M8 10.5v3',
  laptop: 'M3.5 4h9v6.5h-9zM1.5 12.5h13',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.5l-2 9',
  chat: 'M3 3h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5V11H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
  play: 'M5 3l8 5-8 5z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9',
  bell: 'M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3zM6.5 14.5h3',
  expand: 'M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9',
  collapse: 'M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14',
  popout: 'M9 2.5h4.5V7M13.5 2.5 8 8M12 9.5v4h-9v-9h4',
  share: 'M8 10V2.5M5 5 8 2.5 11 5M3.5 8.5v5h9v-5',
  warn: 'M8 2.5 14.2 13H1.8zM8 6.6v3M8 11.3v.1',
  pick: 'M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M8 6v4M6 8h4',
  download: 'M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10',
  branch: 'M4 2v8M12 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 6a6 6 0 0 1-6 6',
  filediff: 'M4 2h5l3 3v9H4zM9 2v3h3M8 7v3M6.5 8.5h3M6.5 12h3',
  bot: 'M8 2.5v2M3.5 5.5h9a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM1.5 8.5v2M14.5 8.5v2M6 8.5v1M10 8.5v1',
  cube: 'M8 1.5l5.5 3.2v6.6L8 14.5l-5.5-3.2V4.7zM8 8l5.5-3.3M8 8v6.5M8 8 2.5 4.7',
  chevronUp: 'M3.5 10 8 5.5 12.5 10',
  canvas: 'M4 2.5h8A1.5 1.5 0 0 1 13.5 4v5A1.5 1.5 0 0 1 12 10.5H4A1.5 1.5 0 0 1 2.5 9V4A1.5 1.5 0 0 1 4 2.5zM5 8c1-3.2 2.2-3.2 3-1.2s2 1.6 3-1.3M5.5 14l.8-3.5M10.5 14l-.8-3.5',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.2V11M8 5h.01',
} as const
export type IconName = keyof typeof P

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      data-icon={name} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={name === 'moreH' || name === 'moreV' ? 2.6 : 1.4} // the three dots are round line ends: at 1.4 each was one pale pixel
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: 'none' }}
    >
      <path d={P[name]} />
    </svg>
  )
}

/** Rail icons (22px box): 2px strokes in currentColor, no cut-outs, so they read on any ground (vibrancy, hover and selected fills) and the three share one weight. */
export function DuoIcon({ name, size = 22 }: { name: 'library' | 'search' | 'gear' | 'pr' | 'issue' | 'usage' | 'update'; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" focusable="false" className="duo-icon" data-icon={name} style={{ flex: 'none' }}>
      {name === 'library' && <><rect x="4" y="3" width="14" height="16" rx="3.25" fill="none" stroke="currentColor" strokeWidth="2" /><rect x="8" y="8" width="6" height="2" rx="1" fill="currentColor" /><rect x="8" y="12" width="4" height="2" rx="1" fill="currentColor" /></>}
      {name === 'search' && <><circle cx="9.5" cy="9.5" r="6" fill="none" stroke="currentColor" strokeWidth="2" /><rect x="14.5" y="15" width="2" height="7" rx="1" fill="currentColor" transform="rotate(-45 15.5 18.5)" /></>}
      {name === 'pr' && <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="6" cy="5.5" r="2" /><circle cx="6" cy="16.5" r="2" /><circle cx="16" cy="16.5" r="2" /><path d="M6 7.5v7M16 14.5V9.5a3 3 0 0 0-3-3h-2.5" /></g>}
      {name === 'issue' && <g fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7.5" /><circle cx="11" cy="11" r="1.5" fill="currentColor" /></g>}
      {name === 'update' && <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3.5v10M7 9.5l4 4 4-4M4.5 17.5h13" /></g>}
      {name === 'usage' && <g fill="currentColor"><rect x="4" y="11" width="3.5" height="7" rx="1.25" /><rect x="9.25" y="6" width="3.5" height="12" rx="1.25" /><rect x="14.5" y="3" width="3.5" height="15" rx="1.25" /></g>}
      {name === 'gear' && <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M9.1 5.0L9.7 2.9L12.3 2.9L12.9 5.0L13.9 5.4L15.8 4.3L17.7 6.2L16.6 8.1L17.0 9.1L19.1 9.7L19.1 12.3L17.0 12.9L16.6 13.9L17.7 15.8L15.8 17.7L13.9 16.6L12.9 17.0L12.3 19.1L9.7 19.1L9.1 17.0L8.1 16.6L6.2 17.7L4.3 15.8L5.4 13.9L5.0 12.9L2.9 12.3L2.9 9.7L5.0 9.1L5.4 8.1L4.3 6.2L6.2 4.3L8.1 5.4z" /><circle cx="11" cy="11" r="2.5" /></g>}
    </svg>
  )
}
