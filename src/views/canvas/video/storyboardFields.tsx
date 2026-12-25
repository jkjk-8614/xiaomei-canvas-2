type Option = string | { value: string; label: string }

export function ChoiceField({ label, value, choices, onChange, className }: {
  label: string
  value: string | undefined
  choices: readonly Option[]
  onChange: (v: string) => void
  className?: string
}) {
  return (
    <label className={className}>
      <span>{label}</span>
      <select value={value ?? ''} onChange={e => onChange(e.target.value)}>
        {choices.map(option => typeof option === 'string'
          ? <option key={option}>{option}</option>
          : <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

export function CheckField({ label, value, onChange, className }: {
  label: string
  value: boolean | undefined
  onChange: (v: boolean) => void
  className?: string
}) {
  return (
    <label className={`sb-check${className ? ` ${className}` : ''}`}>
      <input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

export function TextField({ label, value, onChange, rows = 0, placeholder, className }: {
  label: string
  value: string | undefined
  onChange: (v: string) => void
  rows?: number
  placeholder?: string
  className?: string
}) {
  return (
    <label className={className}>
      <span>{label}</span>
      {rows
        ? <textarea className="nowheel" rows={rows} value={value ?? ''} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
        : <input value={value ?? ''} placeholder={placeholder} onChange={e => onChange(e.target.value)} />}
    </label>
  )
}
