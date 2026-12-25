

export function SettingsIcon({
  name,
}: {
  name: 'download' | 'refresh' | 'list' | 'plus' | 'terminal' | 'search' | 'close' | 'globe' | 'chevron' | 'arrowRight'
}) {
  const paths = {
    download: 'M7 17a4 4 0 1 1 .7-7.94 5 5 0 0 1 9.55-1.38A4.5 4.5 0 0 1 18 17m-6-5v9m-3-3 3 3 3-3',
    refresh: 'M20 11a8 8 0 0 0-14.5-4.6M4 4v4h4M4 13a8 8 0 0 0 14.5 4.6M20 20v-4h-4',
    list: 'm3 6 2 2 4-4m-6 8 2 2 4-4m-6 8 2 2 4-4M13 6h8m-8 6h8m-8 6h8',
    plus: 'M12 5v14M5 12h14',
    terminal: 'm4 6 6 6-6 6m9 0h7',
    search: 'M16.5 16.5 21 21M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    close: 'M18 6 6 18M6 6l12 12',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z',
    chevron: 'm6 9 6 6 6-6',
    arrowRight: 'm9 6 6 6-6 6',
  }
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
