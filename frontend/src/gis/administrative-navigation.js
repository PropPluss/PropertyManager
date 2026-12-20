import { watch } from '@arcgis/core/core/reactiveUtils.js'

export function bindAdministrativeNavigation(view, {
  countyView,
  municipalityView,
  propertyMarkers,
  detailScale,
  onDetailChange,
  onHover,
  onPropertySelect,
}) {
  let active = true
  let selecting = false
  let countyCode = null
  let countyRequest = 0
  let municipalityFocus = null
  let zoomAnchor = null
  let settledPosition = null
  let hoverRevision = 0
  let hoverInProgress = false
  let pendingHover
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

    cancelHover()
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
    if ((!stationary && previous?.[1]) || (focused && !previous?.[2])) cancelHover()
    if (detailed !== previous?.[0]) {
      cancelHover()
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
    cancelHover()
    if (!isDetailed() && !selecting) zoomAnchor = view.toMap(event)
  }

  function clearHover() {
    if (hoveredId === null) return

    hoveredId = null
    highlight?.remove()
    cursor?.remove()
    highlight = null
    cursor = null
    if (active) onHover(null)
  }

  function cancelHover() {
    hoverRevision += 1
    pendingHover = undefined
    clearHover()
  }

  async function mapHitAt(event, layerView) {
    const { results } = await view.hitTest(event, { include: [layerView.layer, propertyMarkers.layer] })
    const marker = results.find(result => result.type === 'graphic' && result.layer === propertyMarkers.layer)?.graphic
    const boundary = results.find(result => result.type === 'graphic' && result.layer === layerView.layer)?.graphic
    const markerBoundary = marker && propertyMarkers.boundaryFor(marker)
    const feature = markerBoundary ?? boundary
    return {
      pin: isMunicipalityFocused() && marker?.attributes?.propertyId ? marker : null,
      feature: layerView === municipalityView && feature?.attributes.countyCode !== countyCode ? null : feature,
    }
  }

  function showHover(event, layerView, feature) {
    const id = feature?.getObjectId()
    if (id == null) {
      clearHover()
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

  function canHover() {
    return active && !selecting && view.stationary && !view.interacting
  }

  function queueHover(event) {
    if (!canHover() || event.native?.pointerType === 'touch') return

    pendingHover = event
    if (!hoverInProgress) updateHover()
  }

  async function updateHover() {
    const event = pendingHover
    pendingHover = undefined
    const layerView = activeLayerView()
    if (!event || !layerView || !canHover()) return

    const revision = hoverRevision
    hoverInProgress = true
    try {
      const hit = await mapHitAt(event, layerView).catch(() => null)
      if (revision !== hoverRevision || !canHover() || layerView !== activeLayerView()) return

      showHover(event, layerView, hit?.feature)
    } finally {
      hoverInProgress = false
      // Process the latest position after a slow hit test instead of queueing every move.
      if (pendingHover) updateHover()
    }
  }

  async function zoomToBoundary(event) {
    const layerView = activeLayerView()
    if (!layerView || selecting) return

    selecting = true
    cancelHover()
    try {
      const { feature, pin } = await mapHitAt(event, layerView)
      if (!active || layerView !== activeLayerView()) return

      onPropertySelect(pin)
      if (pin) return

      const extent = feature?.geometry?.extent
      if (!extent) return

      if (layerView === countyView && Number.isInteger(feature.attributes.countyCode)) {
        countyCode = feature.attributes.countyCode
      }
      await view.goTo(extent.expand(1.16))
      if (active && layerView === municipalityView && Number.isInteger(feature.attributes.natCode)) {
        municipalityFocus = { code: feature.attributes.natCode, scale: view.scale * 1.1 }
        cancelHover()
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
    view.on('pointer-move', queueHover),
    view.on('pointer-leave', cancelHover),
    view.on('drag', cancelHover),
    view.on('click', zoomToBoundary),
  ]

  return () => {
    active = false
    cancelHover()
    handles.forEach(handle => handle.remove())
  }
}
