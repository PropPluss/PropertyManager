import { countyGeoJson, uatGeoJson } from '../gis/boundary-assets.js'

const collator = new Intl.Collator('ro', { sensitivity: 'base', numeric: true })
let optionsPromise

async function loadBoundaryProperties(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Administrative boundaries could not be loaded.')

  const { features } = await response.json()
  return features.map(({ properties }) => properties)
}

function createOption(name, code) {
  const label = name?.trim()
  if (!label || !Number.isSafeInteger(code)) throw new Error('Invalid administrative boundary.')

  return { value: String(code), label: `${label} (${code})` }
}

function compareOptions(first, second) {
  return collator.compare(first.label, second.label)
}

async function loadOptions() {
  const [countyProperties, uatProperties] = await Promise.all([
    loadBoundaryProperties(countyGeoJson),
    loadBoundaryProperties(uatGeoJson),
  ])
  const counties = countyProperties.map(({ name, countyCode }) => createOption(name, countyCode))
    .sort(compareOptions)
  const uatsByCounty = new Map(counties.map(({ value }) => [value, []]))

  for (const { name, countyCode, natCode } of uatProperties) {
    const options = uatsByCounty.get(String(countyCode))
    if (!options) throw new Error('UAT has an unknown county.')
    options.push(createOption(name, natCode))
  }
  for (const options of uatsByCounty.values()) options.sort(compareOptions)

  return { counties, uatsByCounty }
}

export function loadAdministrativeOptions() {
  optionsPromise ??= loadOptions().catch((error) => {
    optionsPromise = undefined
    throw error
  })
  return optionsPromise
}
