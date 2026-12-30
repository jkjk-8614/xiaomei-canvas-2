interface IconProps {
  size?: number
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
})

const imageToolPaths = {
  favorite: 'm12 3 2.7 5.6 6.2.9-4.5 4.4 1.1 6.2-5.5-3-5.5 3 1.1-6.2L3.1 9.5l6.2-.9L12 3z',
  replace: 'M14 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9M3 16l5-5 4 4 3-3 4 4M18 2v6m-3-3h6',
  crop: 'M6 2v15a1 1 0 0 0 1 1h15M2 6h15a1 1 0 0 1 1 1v15',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M4 4l5 5m11-5-5 5m5 11-5-5M4 20l5-5',
  repair: 'M9 5H6a1 1 0 0 0-1 1v3m10-4h3a1 1 0 0 1 1 1v3m0 6v3a1 1 0 0 1-1 1h-3m-6 0H6a1 1 0 0 1-1-1v-3',
  scanText: 'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3m4-8h10M7 12h10m-10 4h6',
  scanSearch: 'M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M14.5 11.2a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0ZM13.6 13.6l3 3',
  server: 'M5 4h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm0 10h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM7 7h.01M7 17h.01',
  edit: 'm4 17 11-11 3 3L7 20a2.1 2.1 0 0 1-3-3Zm8-8 3 3M5 4v4M3 6h4m13 8v4m-2-2h4',
  settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  download: 'M12 3v12m-4-4 4 4 4-4m-11 4v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l5 5',
  generate: 'm10 3 1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8L10 3Zm9 11v6m-3-3h6',
  brush: 'M14 14 21 5l-2-2-9 8m4 3a4 4 0 0 0-6 0C7 15 7 18 3 20c4 1 8 1 10-1a4 4 0 0 0 1-5Z',
  rectangle: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
  ellipse: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  diagonalArrow: 'm5 19 14-14M9 5h10v10',
  compress: 'm4 20 6-6m-5 0h5v5m10-15-6 6m0-5v5h5',
  numberedList: 'm3 4 2-1v5m-2 0h4m-4 5a2 2 0 0 1 4 0c0 1.5-2.5 2.5-4 5h4m3-13h11m-11 7h11m-11 7h11',
  text: 'M4 6V4h16v2m-8-2v16m-4 0h8',
  eraser: 'm7 20-4-4a2 2 0 0 1 0-3l10-10a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-9 9ZM8 8l8 8m-4 4h9',
  undo: 'M9 5 3 10l6 5m-6-5h11a6 6 0 0 1 6 6v2',
  redo: 'm15 5 6 5-6 5m6-5H10a6 6 0 0 0-6 6v2',
  video: 'M3 4h18v16H3zm5 0v16m8-16v16M3 9h5m8 0h5M3 15h5m8 0h5',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10v.01',
  copy: 'M9 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
  camera: 'M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm12 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  compare: 'M4 4.5A1.5 1.5 0 0 1 5.5 3h13A1.5 1.5 0 0 1 20 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5v-15ZM12 3v18M8.8 10 6.8 12l2 2M15.2 10l2 2-2 2',
  flow: 'M9 3h6v6H9zm-7 13h6v5H2zm14 0h6v5h-6zm-4-7v4m-7 3v-3h14v3',
  workflow: 'M3 3h7v7H3zM14 14h7v7h-7zM6.5 10v4a3.5 3.5 0 0 0 3.5 3.5h4',
  dice: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7.5 7.5v.5m9-.5v.5M12 12v.5m-4.5 4v.5m9-.5v.5',
  cornerArrow: 'M5 5v6a4 4 0 0 0 4 4h10m-4-4 4 4-4 4',
  pencil: 'm4 16 12-12a2.8 2.8 0 0 1 4 4L8 20H4v-4Zm10 4h6',
  send: 'm22 2-7 20-4-9-9-4 20-7ZM11 13 22 2',
  play: 'm7 4 13 8-13 8V4Z',
  arrowRight: 'M4 12h15m-6-6 6 6-6 6',
  robot: 'M12 8V4H8M5 14H3m18 0h-2M9 13v2m6-2v2M7 8h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
  flag: 'M5 21V5m0 0c5-4 8 4 14 0v10c-6 4-9-4-14 0',
  grid: 'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
  vector: 'M6 4h12M20 6v12M18 20H6M4 18V6m-2-4h4v4H2zm16 0h4v4h-4zm0 16h4v4h-4zM2 18h4v4H2z',
  flipVertical: 'M2 12h20M5 9l7-6 7 6zm0 6h14l-7 6z',
  flipHorizontal: 'M12 2v20M9 5l-6 7 6 7zm6 0v14l6-7z',
  rotateLeft: 'M4 4v6h6M4.5 10a8 8 0 1 1 .5 7',
  rotateRight: 'M20 4v6h-6m5.5 0a8 8 0 1 0-.5 7',
  save: 'M4 3h13l4 4v14H3V3zm3 0v6h10V3M7 21v-8h10v8',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  shield: 'M12 3 5 6v6c0 5 3.5 8.5 7 9.5 3.5-1 7-4.5 7-9.5V6l-7-3Zm-2.5 9.2 1.8 1.8 3.7-3.8',
  repeat: 'M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  table: 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm0 5h16M10 10v11',
  groupFrame: 'M9 4H6a2 2 0 0 0-2 2v3m11-5h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3m-6 0H6a2 2 0 0 1-2-2v-3m5-3h6v6H9v-6Z',
  promptCursor: 'M7 6h10M12 6v12M5 4v16M19 9h2v6h-2',
  batchQueue: 'M4 5h5v5H4zM4 14h5v5H4zM13 7.5h7m-3-3 3 3-3 3M13 16.5h7m-3-3 3 3-3 3',
  /* 视频系列专属图标 */
  videoPlay: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm4-2v16m10-16v16M10.5 9.2l4.5 2.8-4.5 2.8V9.2Z',
  productVideo: 'M5 8h14l-1 12a1.5 1.5 0 0 1-1.5 1.4h-9A1.5 1.5 0 0 1 6 20L5 8ZM9 8V6a3 3 0 0 1 6 0v2m-4.5 3.8 4.2 2.4-4.2 2.4v-4.8Z',
  autoRemix: 'M19.5 8.5A8.2 8.2 0 0 0 5.3 7.3M19.5 4v4.5H15M4.5 15.5A8.2 8.2 0 0 0 18.7 16.7M4.5 20v-4.5H9M12 9.2 14.4 12 12 14.8 9.6 12 12 9.2Z',
  longRemix: 'M3 7.5A1.5 1.5 0 0 1 4.5 6H9v12H4.5A1.5 1.5 0 0 1 3 16.5v-9ZM15 6h4.5A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5H15V6ZM12 3v3.5M12 9.8v4.4M12 17.5V21',
  dramaSell: 'M4 9.5h16v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9Zm0 0V6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M8.5 4.5l-2 5m8-5-2 5m-3 5a2.5 2.5 0 0 0 5 0',
  dramaRemake: 'M3 5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm11 5h5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-5m7-10h3v3m0-3-3.2 3.2M7 20H4v-3m0 3 3.2-3.2',
  videoBreakdown: 'M3 7h18v10H3V7Zm6 0v10m6-10v10M12 3v18m-2-18h4m-4 18h4',
  /* 图片系列专属图标 */
  aiRender: 'M16.5 14a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM7.2 12.2a3.5 3.5 0 0 1 2.8-1.7M18.2 2.8l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z',
  cloneStamp: 'M4 20.5h16M5 17a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1H5v-1Zm5-2 .6-4.4a3 3 0 1 1 2.8 0L14 15',
  portrait_retouch: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 21a7 7 0 0 1 14 0M19 3l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z',
  expression: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 10h1m6 0h1m-8 4q4 5 8 0',
  portrait_texture: 'M3 9q9-12 18 0M4 14q1-7 8-7t8 8M7 19q2-3 2-6a3 3 0 0 1 6 0q0 5 3 6m-6-6q0 5-2 8m3-3 1 3',
  relight: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  retouchWand: 'm4.5 19.5 12-12a1.7 1.7 0 0 1 2.4 2.4l-12 12a1.7 1.7 0 0 1-2.4-2.4Zm9-11 2 2M7 4v4M5 6h4m10 8v4m-2-2h4',
  localFusion: 'M9.5 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm5 0a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM12 9.5v5',
  eyedropper: 'M13.5 7.5 5 16v3h3l8.5-8.5M12 6l6 6M13.8 7.8l2.6-2.6a2.12 2.12 0 0 1 3 3l-2.6 2.6',
  cameraOrbit: 'M6.5 7h2.2l1.1-1.6h4.4L15.3 7h2.2A1.5 1.5 0 0 1 19 8.5v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 14.5v-6A1.5 1.5 0 0 1 6.5 7Zm7.7 4.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0ZM4 17.2c2.2 1.8 5 2.8 8 2.8 3.2 0 6.1-1.1 8-2.8m-2 2.4 2-2.4-3-.3',
  storyboardStrip: 'M3 4.5A1.5 1.5 0 0 1 4.5 3h15A1.5 1.5 0 0 1 21 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-15Zm0 9h18M9 13.5V21m6-7.5V21M7 10.5l2.8-3 2.5 2.3 2-1.8 2.7 2.5',
  /* 资产系列专属图标 */
  portraitFrame: 'M7 3H5a2 2 0 0 0-2 2v2m14-4h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2m12-7.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM7.5 18a4.5 4.5 0 0 1 9 0',
  propAsset: 'M12 3.5 17 7v5.5L12 16l-5-3.5V7l5-3.5Zm0 6.5 5-3m-5 3v6m0-6L7 7m-2.5 10.2c1.8 1.9 4.5 3 7.5 3s5.7-1.1 7.5-3',
  roleViews: 'M14 7.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM9.5 19v-4.5a2.5 2.5 0 0 1 5 0V19m-8-9.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm-3 9v-3a2 2 0 0 1 3-1.7m14-4.3a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm0 9v-3a2 2 0 0 0-3-1.7',
  roleDesign: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm7 3.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-4.5 7a3 3 0 0 1 5 0M13.5 9H18m-4.5 3.5H18M13.5 16h3',
  faceViews: 'M12 4.5c3.2 0 5.5 2.5 5.5 6.2 0 3.8-2.3 7.3-5.5 7.3S6.5 14.5 6.5 10.7C6.5 7 8.8 4.5 12 4.5Zm0 0V18m-5.4-7.5h10.8M5 19.5c2 1.2 4.4 1.8 7 1.8s5-.6 7-1.8',
  gridQuad: 'M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4ZM12 4v16M4 12h16',
  sceneDesign: 'M3 5h18v14H3V5Zm5 4h8v6H8V9ZM3 5l5 4m13-4-5 4M3 19l5-4m13 4-5-4',
  productBlueprint: 'M4 4v16h16M4 9h2.2M4 14h2.2M10 20v-2.2M15 20v-2.2M10 5.5A1.5 1.5 0 0 1 11.5 4h6A1.5 1.5 0 0 1 19 5.5v8a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 10 13.5v-8ZM13 7.5h3',
  gridDense: 'M3.8 5.2h1.6M8.9 5.2h1.6M14 5.2h1.6M19.1 5.2h1.6M3.8 9.7h1.6M8.9 9.7h1.6M14 9.7h1.6M19.1 9.7h1.6M3.8 14.3h1.6M8.9 14.3h1.6M14 14.3h1.6M19.1 14.3h1.6M3.8 18.8h1.6M8.9 18.8h1.6M14 18.8h1.6M19.1 18.8h1.6',
  timeForward: 'M20.2 12a8.2 8.2 0 1 1-2.4-5.8m.7-2.7v3.8h-3.8M12 8v4l2.8 1.6',
  timeRewind: 'M3.8 12a8.2 8.2 0 1 0 2.4-5.8m-.7-2.7v3.8h3.8M12 8v4l-2.8 1.6',
}

export function IconImageTool({ tool, size = 16 }: IconProps & { tool: keyof typeof imageToolPaths }) {
  return <svg {...base(size)}><path d={imageToolPaths[tool]} /></svg>
}

export function IconFilm({ size = 18 }: IconProps) {
  return <svg {...base(size)}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4" />
  </svg>
}

export function IconComfy({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="5.5" cy="7.5" r="2.2" />
      <circle cx="5.5" cy="16.5" r="2.2" />
      <circle cx="18.5" cy="12" r="2.5" />
      <path d="M7.7 7.5c4 0 4 4.5 8.3 4.5M7.7 16.5c4 0 4-4.5 8.3-4.5" />
    </svg>
  )
}

export function IconChat({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M20 15a3 3 0 0 1-3 3H8l-4 3V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z" />
    </svg>
  )
}

export function IconCanvas({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  )
}

export function IconChart({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 20h18" />
      <path d="M6 20V12M12 20V5M18 20v-5" />
    </svg>
  )
}

export function IconCube({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
    </svg>
  )
}

export function IconFolder({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M3 11h18" />
    </svg>
  )
}

export function IconClock({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  )
}

export function IconTrend({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 3v18h18" />
      <path d="m7 15 3.5-4 3 2.5L20 7" />
    </svg>
  )
}

export function IconNotebook({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  )
}

export function IconHistory({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M6 3v3h3" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  )
}

export function IconChevronDown({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="m6 9.5 6 6 6-6" />
    </svg>
  )
}

export function IconLayers({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 13l9 5 9-5" />
    </svg>
  )
}

export function IconRefresh({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M20 11A8 8 0 0 0 6.3 6.3L4 8.5" />
      <path d="M4 4v4.5h4.5" />
      <path d="M4 13a8 8 0 0 0 13.7 4.7L20 15.5" />
      <path d="M20 20v-4.5h-4.5" />
    </svg>
  )
}

export function IconLink({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" />
    </svg>
  )
}

export function IconGear({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
    </svg>
  )
}

export function IconSun({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" />
    </svg>
  )
}

export function IconDoc({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  )
}

export function IconPalette({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3 3h-2a2 2 0 0 0-1.5 3.3c.4.5.5 1 .5 1.4 0 .8-.7 1.3-3 1.3z" />
      <circle cx="8" cy="10" r="1" />
      <circle cx="12" cy="7.5" r="1" />
      <circle cx="16" cy="10" r="1" />
    </svg>
  )
}

export function IconTray({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 14h4l1.5 2.5h7L17 14h4" />
      <path d="M5 5h14l2 9v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4z" />
    </svg>
  )
}

export function IconX({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

export function IconCheck({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M4 12.5l5 5L20 6.5" />
    </svg>
  )
}

export function IconKeyboard({ size = 16 }: IconProps) {
  return <svg {...base(size)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 9h1m3 0h1m3 0h1M7 13h1m3 0h1m3 0h1m-7 3h6" /></svg>
}

export function IconImage({ size = 18 }: IconProps) {
  return <svg {...base(size)}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m4 18 5-5 3 3 4-5 5 6" /></svg>
}

export function IconUpload({ size = 18 }: IconProps) {
  return <svg {...base(size)}><path d="M6 17a5.5 5.5 0 1 1 3.75-10.5 4.75 4.75 0 0 1 8.55 3.25A3.75 3.75 0 0 1 18.25 17M12 21V12m-3 3 3-3 3 3" /></svg>
}

export function IconLog({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="m3 6 1.5 1.5L7 5M10 6h11M10 12h11M10 18h11M3 11h4v4H3z" /></svg>
}

export function IconLibrary({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="M4 4v16M9 4v16M14 4l5 16" /></svg>
}

export function IconEdit({ size = 14 }: IconProps) {
  return <svg {...base(size)}><path d="M4 16.5V20h3.5l12-12-3.5-3.5-12 12ZM14 6.5 17.5 10" /></svg>
}

export function IconTrash({ size = 14 }: IconProps) {
  return <svg {...base(size)}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" /></svg>
}

export function IconFolderAdd({ size = 15 }: IconProps) {
  return <svg {...base(size)}><path d="M3 5h6l2 2h10v12H3zM9 13h6m-3-3v6" /></svg>
}

export function IconBag({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M5 8h14l-1 12.5H6L5 8Z" />
      <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
    </svg>
  )
}

export function IconGlobe({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18" />
    </svg>
  )
}

export function IconPlay({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M10 9.5v5l4.5-2.5z" />
    </svg>
  )
}

export function IconSearch({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  )
}

export function IconChevronLeft({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="m14.5 6-6 6 6 6" />
    </svg>
  )
}

export function IconChevronRight({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="m9.5 6 6 6-6 6" />
    </svg>
  )
}

export function IconReload({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </svg>
  )
}

export function IconExternal({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M14 4h6v6M20 4l-8.5 8.5" />
      <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
    </svg>
  )
}

export function IconPlus({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function IconArrowRight({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M4 12h15m-6-6 6 6-6 6" />
    </svg>
  )
}

export function IconSparkle({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 3.5 13.9 9l5.6 2-5.6 2-1.9 5.5-1.9-5.5L4.5 11l5.6-2L12 3.5Z" />
    </svg>
  )
}

export function IconTasks({ size = 18 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="m3.5 6.5 1.5 1.5 2.5-2.5M3.5 12.5l1.5 1.5 2.5-2.5M3.5 18.5l1.5 1.5 2.5-2.5" />
      <path d="M11 6.5h9.5M11 12.5h9.5M11 18.5h9.5" />
    </svg>
  )
}

export function IconSliders({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4" />
    </svg>
  )
}

export function IconStar({ size = 15, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <svg {...base(size)} fill={filled ? 'currentColor' : 'none'}>
      <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
    </svg>
  )
}

export function IconUsers({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20" />
      <circle cx="10" cy="8" r="3.5" />
      <path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15 4.8a3.5 3.5 0 0 1 0 6.4" />
    </svg>
  )
}

export function IconShare({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="18" cy="5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="19" r="2.5" />
      <path d="m8.3 10.7 7.4-4.4m-7.4 7 7.4 4.4" />
    </svg>
  )
}

export function IconFilter({ size = 15 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z" />
    </svg>
  )
}

export function IconDownload({ size = 15 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" />
    </svg>
  )
}

export function IconZoomIn({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2M11 8v6M8 11h6" />
    </svg>
  )
}

export function IconZoomOut({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2M8 11h6" />
    </svg>
  )
}

export function IconCalendar({ size = 15 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </svg>
  )
}

export function IconBookmark({ size = 15, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <svg {...base(size)} fill={filled ? 'currentColor' : 'none'}>
      <path d="M6 4h12a1 1 0 0 1 1 1v16l-7-4-7 4V5a1 1 0 0 1 1-1Z" />
    </svg>
  )
}

export function IconMusic({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M9 18V6l11-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="17.5" cy="16" r="2.5" />
    </svg>
  )
}

export function IconArrowUp({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 19V5m-6 6 6-6 6 6" />
    </svg>
  )
}

export function IconArrowDown({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M12 5v14m-6-6 6 6 6-6" />
    </svg>
  )
}

export function IconFolderMove({ size = 15 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M12 11l3 3-3 3m-4-3h7" />
    </svg>
  )
}

export function IconTarget({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
    </svg>
  )
}

export function IconListBullets({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
    </svg>
  )
}

export function IconImagesStack({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="6" y="4" width="14" height="12" rx="2" />
      <circle cx="10.5" cy="8.5" r="1.3" />
      <path d="m7.5 14 3.5-3.2 2.4 2.2 2.1-1.9 3 2.9" />
      <path d="M4 9v9a2 2 0 0 0 2 2h10" />
    </svg>
  )
}

export function IconVideoCam({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10 5-2.8v9.6L16 14z" />
    </svg>
  )
}

export function IconHelpCircle({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2.9-1.2 1.8m0 3.3h.01" />
    </svg>
  )
}

export function IconFollowArrow({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M5 6v6a3 3 0 0 0 3 3h11" />
      <path d="m15 11 4 4-4 4" />
    </svg>
  )
}

export function IconAlignGuides({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M4 7h16M7 12h10M4 17h16" />
    </svg>
  )
}

export function IconAutoAvoid({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M15 4h5v5M20 4l-6 6M9 20H4v-5M4 20l6-6" />
    </svg>
  )
}

export function IconFitView({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" />
    </svg>
  )
}

export function IconWifi({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <path d="M5 12.6a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 8.8a15 15 0 0 1 20 0M12 19.5h.01" />
    </svg>
  )
}

export function IconMic({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-3.5 0h7" />
    </svg>
  )
}

export function IconTimeline({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="5.5" width="18" height="15" rx="2.5" />
      <path d="M13.5 3v17.5m-2-17.5h4M6 10h5m-2 3.5h8.5M6 17h4.5" />
    </svg>
  )
}

export function IconLock({ size = 14, locked = true }: IconProps & { locked?: boolean }) {
  return (
    <svg {...base(size)}>
      <rect x="5" y="11" width="14" height="10" rx="2.2" />
      {locked
        ? <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
        : <path d="M8 11V7.5a4 4 0 0 1 7.6-1.7" />}
    </svg>
  )
}
