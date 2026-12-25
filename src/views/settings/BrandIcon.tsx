import { type PresetKey } from './providerPresets'

export function BrandIcon({
  presetKey,
  variant = 'http',
}: {
  presetKey?: PresetKey
  variant?: 'http' | 'cli' | 'web'
}) {
  if (variant === 'cli') {
    return (
      <span className="api-platform-icon is-cli" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="3.5" />
          <path d="m8 9.5 3 2.5-3 2.5" />
          <path d="M13 14.5h3.5" />
        </svg>
      </span>
    )
  }

  if (variant === 'web') {
    return (
      <span className="api-platform-icon is-web" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8M3.6 15h16.8" />
          <path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z" />
        </svg>
      </span>
    )
  }

  switch (presetKey) {
    case 'yanzu':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect x="2" y="2" width="20" height="20" rx="6" fill="#4338ca" />
            <path d="m7 7 5 6v4m0-4 5-6" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="17" cy="17" r="1.5" fill="#67e8f9" />
          </svg>
        </span>
      )
    case '6789api':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id="g6789" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop stopColor="#ff4db8" />
                <stop offset="0.5" stopColor="#7c4dff" />
                <stop offset="1" stopColor="#00d2ff" />
              </linearGradient>
            </defs>
            <circle cx="12" cy="12" r="7.5" stroke="url(#g6789)" strokeWidth="3.2" />
            <circle cx="15" cy="9" r="2" fill="#ff4db8" />
          </svg>
        </span>
      )
    default:
      return (
        <span className="api-platform-icon is-custom" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.9 4.9" />
            <path d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.2-1.2" />
          </svg>
        </span>
      )
  }
}
