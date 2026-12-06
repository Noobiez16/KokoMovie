const paths = {
  movie: 'M3 7h18v14H3V7m0 0 3-4h4L7 7m6 0 3-4h4l-3 4',
  series: 'M3 5h18v14H3V5m5 17h8M9 2l3 3 3-3',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  close: 'm6 6 12 12M18 6 6 18',
  menu: 'M4 6h16M4 12h16M4 18h16',
  list: 'M6 3h12v19l-6-4-6 4V3',
  play: 'm9 6 10 6-10 6V6',
  download: 'M12 3v13m-5-5 5 5 5-5M3 17v4h18v-4',
  providers: 'M7 3v5m10-5v5M5 8h14v4a7 7 0 0 1-14 0V8m7 11v3',
  settings: 'M9 2H15L15.6 4.4 17.2 5.4 19.6 4.7 22.6 9.9 20.8 11V13L22.6 14.1 19.6 19.3 17.2 18.6 15.6 19.6 15 22H9L8.4 19.6 6.8 18.6 4.4 19.3 1.4 14.1 3.2 13V11L1.4 9.9 4.4 4.7 6.8 5.4 8.4 4.4Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  changelog: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
} as const
export function Icon({ name, className = 'h-5 w-5' }: { name: keyof typeof paths; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
