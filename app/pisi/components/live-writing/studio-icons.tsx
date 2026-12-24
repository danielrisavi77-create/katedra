import type { StudioAgentKey } from './studio-model'

const PATHS = {
  istrazivac: 'M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12M15 15l5 5',
  planer: 'M5 6h9M5 12h14M5 18h6',
  pisac: 'M5 19l1.2-4.4L16 4.8a1.9 1.9 0 0 1 2.7 0l.5.5a1.9 1.9 0 0 1 0 2.7L9.4 17.8zM14 7l3 3',
  citati: 'M5 12.5l4.5 4.5L19 7.5',
  mentor: 'M3 12c2.3-4 5.3-6 9-6s6.7 2 9 6c-2.3 4-5.3 6-9 6s-6.7-2-9-6M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5',
  menu: 'M4 7h16M4 12h16M4 17h10',
  close: 'M6 6l12 12M18 6L6 18',
  pause: 'M9 5.5v13M15 5.5v13',
  play: 'M8 5.5l10.5 6.5L8 18.5z',
  send: 'M12 19V6M6 11.5L12 5.5l6 6',
  pages: 'M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12.5h5M10 16h5',
  next: 'M9.5 6l6 6-6 6',
  back: 'M19 12H5M11 6l-6 6 6 6',
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  undo: 'M9 7.5L4.5 12 9 16.5M5 12h9a5 5 0 0 1 5 5v.5',
  heading: 'M6 5.5v13M18 5.5v13M6 12h12',
  list: 'M9.5 6.5H20M9.5 12H20M9.5 17.5H20M5 6.5h.01M5 12h.01M5 17.5h.01',
  footnote: 'M4 9h8M4 13.5h16M4 18h16M17.5 4v5.5M17.5 4L15.5 5.5',
  table: 'M4.5 5.5h15v13h-15zM4.5 10h15M10 10v8.5',
  download: 'M12 4.5V15M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14',
} as const
export type StudioIconName = keyof typeof PATHS

export function StudioIcon({ name }: { name: StudioIconName }) {
  return <svg className="lws-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>
}

export function AgentMark({ agent, state = 'idle' }: { agent: StudioAgentKey; state?: string }) {
  return <span className="lws-agent-mark" data-agent={agent} data-state={state} aria-hidden="true"><StudioIcon name={agent} /></span>
}
