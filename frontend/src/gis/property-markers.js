import Graphic from '@arcgis/core/Graphic.js'
import { execute as labelPoint } from '@arcgis/core/geometry/operators/labelPointOperator.js'
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer.js'
import PictureMarkerSymbol from '@arcgis/core/symbols/PictureMarkerSymbol.js'
import SimpleMarkerSymbol from '@arcgis/core/symbols/SimpleMarkerSymbol.js'
import { apiRequest } from '../lib/api'

const pinSymbol = new SimpleMarkerSymbol({
  style: 'path',
  path: 'M12 0C5.4 0 0 5.4 0 12c0 8 12 20 12 20s12-12 12-20C24 5.4 18.6 0 12 0z',
  color: '#155e55',
  outline: { color: '#fff', width: 1.5 },
  size: 20,
  yoffset: 10,
})

export const repairMarkerColor = '#a04713'
const repairSymbol = new SimpleMarkerSymbol({
  style: 'diamond',
  color: repairMarkerColor,
  outline: { color: '#fff', width: 1.5 },
  size: 20,
})

function administrativeCode(value) {
  const text = String(value ?? '').trim()
  const code = Number(text)
  return /^\d+$/.test(text) && Number.isSafeInteger(code) && code > 0 ? code : null
}

function groupByCounty(locations) {
  const counties = new Map()
  for (const location of locations) {
    const { county_code, uat_code } = location
    const countyCode = administrativeCode(county_code)
    if (countyCode === null) continue

    if (!counties.has(countyCode)) counties.set(countyCode, { count: 0, municipalities: new Map() })
    const county = counties.get(countyCode)
    county.count += 1

    const municipalityCode = administrativeCode(uat_code)
    if (municipalityCode === null) continue

    if (!county.municipalities.has(municipalityCode)) county.municipalities.set(municipalityCode, [])
    county.municipalities.get(municipalityCode).push(location)
  }
  return counties
}

function matchesFilters(location, { condition, propertyType, repairs }) {
  return (!condition || location.technical_condition === condition)
    && (!propertyType || location.property_type === propertyType)
    && (!repairs || location.needs_repairs === (repairs === 'open'))
}

function createCountSymbol(count) {
  // Draw the label with a local font so the whole badge remains clickable without Esri fonts.
  const text = String(count)
  const size = Math.max(30, text.length * 8 + 14)
  const center = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size * 2
  const context = canvas.getContext('2d')
  context.scale(2, 2)
  context.beginPath()
  context.arc(center, center, center - 1.5, 0, Math.PI * 2)
  context.fillStyle = '#155e55'
  context.fill()
  context.strokeStyle = '#fff'
  context.lineWidth = 2
  context.stroke()
  context.fillStyle = '#fff'
  context.font = 'bold 14px sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(text, center, center)
  return new PictureMarkerSymbol({ url: canvas.toDataURL(), width: `${size}px`, height: `${size}px` })
}

function propertyPins(locations) {
  return locations.filter(({ latitude, longitude }) => (
    Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180
  )).map(({ id, latitude, longitude, needs_repairs }) => new Graphic({
    geometry: { type: 'point', latitude, longitude, spatialReference: { wkid: 4326 } },
    attributes: { propertyId: id },
    symbol: needs_repairs ? repairSymbol : pinSymbol,
  }))
}

export function bindPropertyMarkers(map, { countyLayer, municipalityLayer, initialFilters, onGraphicsReset, onReady, onError }) {
  const layer = new GraphicsLayer({ id: 'property-markers', title: 'Proprietăți' })
  const controller = new AbortController()
  const boundaries = new Map()
  const countSymbols = new Map()
  let locations
  let filters = initialFilters
  let filtersAvailable = false
  let counties
  let level
  let revision = 0
  map.add(layer)

  async function render() {
    const currentRevision = ++revision
    boundaries.clear()
    layer.removeAll()
    if (!counties || !level) return

    const { kind, countyCode, municipalityCode } = level
    const county = counties.get(countyCode)
    if (kind === 'municipality') {
      layer.addMany(propertyPins(county?.municipalities.get(municipalityCode) ?? []))
      return
    }

    const overview = kind === 'country'
    const boundaryLayer = overview ? countyLayer : municipalityLayer
    const groups = overview ? counties : county?.municipalities
    if (!boundaryLayer || !groups?.size) return

    const codeField = overview ? 'countyCode' : 'natCode'
    const propertyAreas = `${codeField} IN (${[...groups.keys()].join(', ')})`
    const result = await boundaryLayer.queryFeatures({
      where: overview ? propertyAreas : `countyCode = ${countyCode} AND ${propertyAreas}`,
      outFields: overview ? ['name', 'countyCode'] : ['name', 'countyCode', 'natCode'],
      returnGeometry: true,
    }).catch(error => {
      if (currentRevision === revision) throw error
      return null
    })
    if (!result || controller.signal.aborted || currentRevision !== revision) return

    const graphics = []
    for (const feature of result.features) {
      const code = feature.attributes[codeField]
      const group = groups.get(code)
      const count = overview ? group?.count : group?.length
      if (!count || !feature.geometry) continue

      boundaries.set(code, feature)
      if (!countSymbols.has(count)) countSymbols.set(count, createCountSymbol(count))
      graphics.push(new Graphic({
        geometry: labelPoint(feature.geometry),
        attributes: { boundaryCode: code, count },
        symbol: countSymbols.get(count),
      }))
    }
    layer.addMany(graphics)
  }

  function reportError() {
    if (!controller.signal.aborted) onError()
  }

  function applyFilters() {
    if (!locations) return

    counties = groupByCounty(filtersAvailable ? locations.filter(location => matchesFilters(location, filters)) : locations)
    return render()
  }

  apiRequest('/api/properties/map', { signal: controller.signal }).then(data => {
    if (controller.signal.aborted) return

    locations = data.locations
    filtersAvailable = data.filtersAvailable === true
    const propertyTypes = [...new Set(locations.map(location => location.property_type).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'ro'))
    onReady({ filtersAvailable, propertyTypes })
    return applyFilters()
  }).catch(reportError)

  return {
    layer,
    boundaryFor: graphic => boundaries.get(graphic.attributes?.boundaryCode),
    setFilters(nextFilters) {
      filters = nextFilters
      onGraphicsReset()
      applyFilters()?.catch(reportError)
    },
    setLevel(nextLevel) {
      if (level?.kind === nextLevel.kind && level.countyCode === nextLevel.countyCode
        && level.municipalityCode === nextLevel.municipalityCode) return

      level = nextLevel
      onGraphicsReset()
      render().catch(reportError)
    },
    destroy() {
      controller.abort()
      map.remove(layer)
      layer.destroy()
    },
  }
}
