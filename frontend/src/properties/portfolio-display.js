export const conditionLabels = {
  good: 'Bună', fair: 'Satisfăcătoare', poor: 'Nesatisfăcătoare',
  uninspected: 'Fără inspecție', unknown: 'Stare necunoscută',
}

export function canonicalCode(value) {
  const code = String(value ?? '').trim()
  return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code
}

export function countyLabel(code, catalogue) {
  return catalogue?.counties.find(option => option.value === canonicalCode(code))?.label ?? `Județ ${code}`
}

export function uatLabel(code, county, catalogue) {
  return catalogue?.uatsByCounty.get(canonicalCode(county))?.find(option => option.value === canonicalCode(code))?.label ?? `UAT ${code}`
}
