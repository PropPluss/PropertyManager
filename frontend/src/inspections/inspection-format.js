export const CONDITIONS = [
  ['good', 'Bună'],
  ['fair', 'Satisfăcătoare'],
  ['poor', 'Nesatisfăcătoare'],
]

export function formatCondition(value) {
  return CONDITIONS.find(([key]) => key === value)?.[1] ?? (value || '—')
}
