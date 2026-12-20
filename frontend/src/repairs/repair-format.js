export const STATUSES = [
  ['pending', 'Semnalată'],
  ['in_progress', 'În lucru'],
  ['resolved', 'Rezolvată'],
]

export const PRIORITIES = [
  ['low', 'Scăzută'],
  ['medium', 'Medie'],
  ['high', 'Ridicată'],
]

export function repairLabel(options, value) {
  return options.find(([key]) => key === value)?.[1] ?? (value || '—')
}
