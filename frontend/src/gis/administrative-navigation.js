import { watch } from '@arcgis/core/core/reactiveUtils.js'

export function bindAdministrativeNavigation(view, {
  countyView,
  municipalityView,
  propertyMarkers,
  detailScale,
  onDetailChange,
  onHover,
}) {
  let active = true
  let selecting = false
  let countyCode = null
  let countyRequest = 0
  let municipalityFocus = null
  let zoomAnchor = null
  let settledPosition = null
  let hoverRequest = 0
  let hoverInProgress = false
  let pendingHover = null
  let hoveredId = null
  let highlight
  let cursor

  const municipalityLayer = municipalityView?.layer
  const isDetailed = () => view.scale <= detailScale
  const isMunicipalityFocused = () => municipalityFocus !== null && view.scale <= municipalityFocus.scale
  const activeLayerView = () => {
    if (!isDetailed()) return countyView
    return municipalityLayer?.visible ? municipalityView : null
  }

  function updateMunicipalities() {
    if (!municipalityLayer) return

    const show = isDetailed() && countyCode !== null
    if (show) municipalityLayer.definitionExpression = `countyCode = ${countyCode}`
    municipalityLayer.visible = show
    onDetailChange(show)
  }

  function updatePropertyMarkers() {
    if (!isDetailed()) {
      propertyMarkers.setLevel({ kind: 'country' })
    } else if (isMunicipalityFocused()) {
      propertyMarkers.setLevel({ kind: 'municipality', countyCode, municipalityCode: municipalityFocus.code })
    } else {
      propertyMarkers.setLevel({ kind: 'county', countyCode })
    }
  }

  async function selectCountyAt(point, isCurrent = () => true) {
    if (!municipalityLayer || !countyView || !point) return

    const request = ++countyRequest
    const result = await countyView.layer.queryFeatures({
      geometry: point,
      spatialRelationship: 'intersects',
      outFields: ['countyCode'],
      returnGeometry: false,
    }).catch(() => null)
    if (!result || !active || request !== countyRequest || !isDetailed() || !isCurrent()) return

    const code = result.features[0]?.attributes.countyCode
    const nextCounty = Number.isInteger(code) ? code : null
    if (nextCounty === countyCode) return

    clearHover()
    countyCode = nextCounty
    municipalityFocus = null
    updateMunicipalities()
    updatePropertyMarkers()
  }

  function updateCountyAfterPan(position) {
    if (!position) return

    const previous = settledPosition
    settledPosition = position
    if (!previous || !isDetailed() || selecting) return

    const [x, y, resolution] = position
    const [previousX, previousY, previousResolution] = previous
    const sameZoom = Math.abs(resolution - previousResolution) <= previousResolution * 1e-6
    if (!sameZoom || (x === previousX && y === previousY)) return

    selectCountyAt(view.center, () => (
      view.stationary && !selecting && view.center.x === x && view.center.y === y
    ))
  }

  function handleViewChange([detailed, stationary, focused], previous) {
    if (!stationary || (focused && !previous?.[2])) clearHover()
    if (detailed !== previous?.[0]) {
      clearHover()
      if (!detailed) {
        countyRequest += 1
        countyCode = null
        municipalityFocus = null
      }
      updateMunicipalities()
      if (detailed && countyCode === null) {
        selectCountyAt(zoomAnchor ?? view.center)
      }
      zoomAnchor = null
    }
    if (stationary) zoomAnchor = null
    updatePropertyMarkers()
  }

  function rememberZoomAnchor(event) {
    clearHover()
    if (!isDetailed() && !selecting) zoomAnchor = view.toMap(event)
  }

  function clearHover() {
    hoverRequest += 1
    pendingHover = null
    clearHoverDisplay()
  }

  function clearHoverDisplay() {
    hoveredId = null
    highlight?.remove()
    cursor?.remove()
    highlight = null
    cursor = null
    if (active) onHover(null)
  }

  async function boundaryAt(event, layerView) {
    const { results } = await view.hitTest(event, { include: [layerView.layer, propertyMarkers.layer] })
    const marker = results.find(result => result.type === 'graphic' && result.layer === propertyMarkers.layer)?.graphic
    const boundary = results.find(result => result.type === 'graphic' && result.layer === layerView.layer)?.graphic
    const markerBoundary = marker && propertyMarkers.boundaryFor(marker)
    if (marker && !markerBoundary && event.type === 'click') return null

    const feature = markerBoundary ?? boundary
    if (layerView === municipalityView && feature?.attributes.countyCode !== countyCode) return null
    return feature
  }

  async function hoverBoundary(event) {
    const layerView = activeLayerView()
    if (!canHover(event, layerView)) {
      clearHover()
      return
    }

    // Keep only the newest waiting position while the current lookup finishes.
    pendingHover = { event, layerView }
    if (hoverInProgress) return

    hoverInProgress = true
    try {
      while (active && pendingHover) {
        const { event, layerView } = pendingHover
        pendingHover = null
        if (!canHover(event, layerView)) continue

        const request = hoverRequest
        const feature = await boundaryAt(event, layerView).catch(() => null)
        if (request !== hoverRequest || !canHover(event, layerView)) continue

        showHover(feature, event, layerView)
      }
    } finally {
      hoverInProgress = false
    }
  }

  function canHover(event, layerView) {
    return active && layerView && layerView === activeLayerView()
      && !selecting && view.stationary && !view.interacting
      && event.native?.pointerType !== 'touch'
  }

  function showHover(feature, event, layerView) {
    const id = feature?.getObjectId()
    if (id == null) {
      clearHoverDisplay()
      return
    }
    const showHighlight = layerView !== municipalityView || !isMunicipalityFocused()
    if (id !== hoveredId || !showHighlight) {
      highlight?.remove()
      highlight = null
    }
    if (showHighlight) {
      highlight ??= layerView.highlight(feature, { name: 'boundary-hover' })
    }
    cursor ??= view.acquireCursor('pointer')
    hoveredId = id

    onHover({
      name: feature.attributes.name,
      x: event.x,
      y: event.y,
      width: view.width,
      height: view.height,
    })
  }

  async function zoomToBoundary(event) {
    const layerView = activeLayerView()
    if (!layerView || selecting) return

    selecting = true
    clearHover()
    try {
      const feature = await boundaryAt(event, layerView)
      const extent = feature?.geometry?.extent
      if (!active || !extent || layerView !== activeLayerView()) return

      if (layerView === countyView && Number.isInteger(feature.attributes.countyCode)) {
        countyCode = feature.attributes.countyCode
      }
      await view.goTo(extent.expand(1.16))
      if (active && layerView === municipalityView && Number.isInteger(feature.attributes.natCode)) {
        municipalityFocus = { code: feature.attributes.natCode, scale: view.scale * 1.1 }
        clearHover()
        updatePropertyMarkers()
      }
    } catch (error) {
      if (active && error?.name !== 'AbortError') {
        console.error('Administrative boundary navigation failed.', error)
      }
    } finally {
      selecting = false
      if (!isDetailed()) countyCode = null
    }
  }

  view.highlights.add({ name: 'boundary-hover', color: '#234a3b', haloOpacity: 0, fillOpacity: 0.22 })
  const handles = [
    watch(() => [isDetailed(), view.stationary, isMunicipalityFocused()], handleViewChange, { initial: true }),
    watch(
      () => view.stationary && [view.center.x, view.center.y, view.resolution],
      updateCountyAfterPan,
      { initial: true },
    ),
    view.on('mouse-wheel', rememberZoomAnchor),
    view.on('double-click', rememberZoomAnchor),
    view.on('pointer-move', hoverBoundary),
    view.on('pointer-leave', clearHover),
    view.on('drag', clearHover),
    view.on('click', zoomToBoundary),
  ]

  return () => {
    active = false
    clearHover()
    handles.forEach(handle => handle.remove())
  }
}
