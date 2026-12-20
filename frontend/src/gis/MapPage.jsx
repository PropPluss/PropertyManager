import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import esriConfig from '@arcgis/core/config.js'
import Basemap from '@arcgis/core/Basemap.js'
import Map from '@arcgis/core/Map.js'
import { watch } from '@arcgis/core/core/reactiveUtils.js'
import Extent from '@arcgis/core/geometry/Extent.js'
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer.js'
import MapView from '@arcgis/core/views/MapView.js'
import '@arcgis/core/assets/esri/themes/light/main.css'
import { bindAdministrativeNavigation } from './administrative-navigation.js'
import { countyGeoJson, uatGeoJson } from './boundary-assets.js'
import { MapFilters } from './MapFilters.jsx'
import { bindPropertyMarkers, repairMarkerColor } from './property-markers.js'
import { PropertyPopup } from './PropertyPopup.jsx'
import './map.css'

const apiKey = import.meta.env.VITE_ARCGIS_API_KEY?.trim()
const defaultFilters = { condition: '', propertyType: '', repairs: '' }
const romaniaExtent = new Extent({
  xmin: 19.7,
  ymin: 43.2,
  xmax: 30.3,
  ymax: 48.7,
  spatialReference: { wkid: 4326 },
})

const municipalities = {
  id: 'municipalities',
  title: 'UAT-uri',
  url: uatGeoJson,
  color: '#678e87',
  width: 0.6,
}
const counties = {
  id: 'counties',
  title: 'Județe',
  url: countyGeoJson,
  color: '#234a3b',
  width: 1.5,
}
const boundaryLayers = [municipalities, counties]

function createBoundaryLayer({ id, title, url, color, width }) {
  return new GeoJSONLayer({
    id,
    title,
    url: new URL(url, window.location.href).href,
    visible: id === counties.id,
    outFields: id === municipalities.id ? ['name', 'countyCode', 'natCode'] : ['name', 'countyCode'],
    renderer: {
      type: 'simple',
      symbol: {
        type: 'simple-fill',
        // A transparent fill lets ArcGIS hit-test the polygon interior.
        color: [0, 0, 0, 0],
        outline: { color, width },
      },
    },
  })
}

function BoundaryLabel({ name, x, y, width, height }) {
  const placeLeft = x > width / 2
  const placeAbove = y > height - 90
  return (
    <div
      className="gis-boundary-label"
      role="tooltip"
      style={{
        [placeLeft ? 'right' : 'left']: (placeLeft ? width - x : x) + 12,
        [placeAbove ? 'bottom' : 'top']: (placeAbove ? height - y : y) + 12,
        maxWidth: Math.min(220, (placeLeft ? x : width - x) - 20),
      }}
    >
      {name}
    </div>
  )
}

export default function MapPage() {
  const containerRef = useRef(null)
  const propertyMarkersRef = useRef(null)
  const filtersRef = useRef(defaultFilters)
  const [attempt, setAttempt] = useState(0)
  const [mapStatus, setMapStatus] = useState('loading')
  const [propertyError, setPropertyError] = useState(false)
  const [showMunicipalities, setShowMunicipalities] = useState(false)
  const [hoveredBoundary, setHoveredBoundary] = useState(null)
  const [propertyPopup, setPropertyPopup] = useState(null)
  const [filters, setFilters] = useState(defaultFilters)
  const [filterOptions, setFilterOptions] = useState(null)

  useEffect(() => {
    if (!apiKey) return

    let active = true
    let view
    let removeNavigation
    let popupWatch
    let popupContent
    let propertyMarkers
    let sources = []

    function clearPropertyPopup() {
      if (!popupContent) return

      popupContent = null
      setPropertyPopup(null)
      view.closePopup()
    }

    function selectProperty(pin) {
      if (!pin) {
        clearPropertyPopup()
        return
      }

      const propertyId = pin.attributes.propertyId
      const content = document.createElement('div')
      popupContent = content
      setPropertyPopup({ propertyId, content })
      view.openPopup({ location: pin.geometry, title: 'Proprietate', content }).catch(error => {
        if (!active || popupContent !== content) return

        clearPropertyPopup()
        if (error?.name !== 'AbortError') console.error('Property popup failed to open.', error)
      })
    }

    async function initializeMap() {
      esriConfig.apiKey = apiKey
      const basemap = new Basemap({ style: { id: 'arcgis/light-gray' } })
      const boundaries = boundaryLayers.map(createBoundaryLayer)
      sources = [basemap, ...boundaries]

      const [baseResult, ...overlayResults] = await Promise.allSettled([
        basemap.loadAll(),
        ...boundaries.map(layer => layer.load()),
      ])
      if (!active) return

      const unavailable = []
      const baseLoaded = baseResult.status === 'fulfilled'
      if (!baseLoaded) {
        unavailable.push('harta de bază ArcGIS')
        basemap.destroy()
      }
      const availableLayers = boundaries.filter((layer, index) => {
        if (overlayResults[index].status === 'fulfilled') return true
        unavailable.push(layer.title)
        layer.destroy()
        return false
      })

      view = new MapView({
        container: containerRef.current,
        map: new Map({ basemap: baseLoaded ? basemap : null, layers: availableLayers }),
        spatialReference: { wkid: 3857 },
        extent: romaniaExtent,
        constraints: { snapToZoom: false },
        popupEnabled: false,
        popup: { visibleElements: { actionBar: false } },
      })
      await view.when()
      if (!active) return
      // Fit the extent once the view knows the container size.
      await view.goTo(romaniaExtent, { animate: false })
      if (!active) return

      const overviewScale = view.scale
      const finerLods = view.constraints.effectiveLODs?.filter(lod => lod.scale < overviewScale)
      if (finerLods?.length) {
        // Include the fitted scale so ArcGIS does not round the limit to a tile level.
        view.constraints.lods = [
          { level: 0, scale: overviewScale, resolution: view.resolution },
          ...finerLods.map(({ scale, resolution }, index) => ({ level: index + 1, scale, resolution })),
        ]
      }
      view.constraints.minScale = overviewScale
      const detailScale = overviewScale / 1.8
      const municipalityLayer = view.map.findLayerById(municipalities.id)
      if (municipalityLayer) municipalityLayer.minScale = detailScale

      const countyLayer = view.map.findLayerById(counties.id)
      const [countyView, municipalityView] = await Promise.all([
        countyLayer && view.whenLayerView(countyLayer),
        municipalityLayer && view.whenLayerView(municipalityLayer),
      ])
      if (!active) return

      popupWatch = watch(() => view.popup?.visible, (visible, wasVisible) => {
        if (!visible && wasVisible && active) {
          popupContent = null
          setPropertyPopup(null)
        }
      })
      propertyMarkers = bindPropertyMarkers(view.map, {
        countyLayer,
        municipalityLayer,
        initialFilters: filtersRef.current,
        onGraphicsReset: clearPropertyPopup,
        onReady: setFilterOptions,
        onError: () => {
          setFilterOptions(current => current ?? { filtersAvailable: false, propertyTypes: [] })
          setPropertyError(true)
        },
      })
      propertyMarkersRef.current = propertyMarkers
      removeNavigation = bindAdministrativeNavigation(view, {
        countyView,
        municipalityView,
        propertyMarkers,
        detailScale,
        onDetailChange: setShowMunicipalities,
        onHover: setHoveredBoundary,
        onPropertySelect: selectProperty,
      })
      setMapStatus(unavailable.length ? `Încărcare nereușită pentru ${unavailable.join(', ')}.` : 'ready')
    }

    const frame = window.requestAnimationFrame(() => {
      initializeMap().catch(() => {
        if (active) setMapStatus('Harta GIS nu a putut fi inițializată.')
      })
    })

    return () => {
      active = false
      window.cancelAnimationFrame(frame)
      removeNavigation?.()
      popupWatch?.remove()
      propertyMarkersRef.current = null
      propertyMarkers?.destroy()
      if (view) {
        view.destroy()
      } else {
        for (const source of sources) {
          source.cancelLoad()
          source.destroy()
        }
      }
    }
  }, [attempt])

  function changeFilters(nextFilters) {
    filtersRef.current = nextFilters
    setFilters(nextFilters)
    propertyMarkersRef.current?.setFilters(nextFilters)
  }

  function retryMap() {
    setMapStatus('loading')
    setPropertyError(false)
    setShowMunicipalities(false)
    setHoveredBoundary(null)
    setPropertyPopup(null)
    setFilterOptions(null)
    setAttempt(value => value + 1)
  }

  return (
    <section className="gis-page" aria-labelledby="gis-title">
      {apiKey && <MapFilters values={filters} options={filterOptions} onChange={changeFilters} onReset={() => changeFilters(defaultFilters)} />}
      <div className={apiKey ? 'gis-overlay gis-overlay-with-filters' : 'gis-overlay'}>
        <header className="gis-heading">
          <h1 id="gis-title">Hartă</h1>
          {apiKey && (
            <ul className="gis-legend" aria-label="Legendă">
              {(showMunicipalities ? [counties, municipalities] : [counties]).map(({ id, title, color, width }) => (
                <li key={id}><span style={{ backgroundColor: color, height: `${width}pt` }} />{title}</li>
              ))}
              <li><span className="gis-repair-legend" style={{ backgroundColor: repairMarkerColor }} />Reparații deschise</li>
            </ul>
          )}
        </header>
        {!apiKey ? (
          <p className="error-message gis-message" role="alert">Cheia ArcGIS lipsește din configurația aplicației.</p>
        ) : (
          <>
            {mapStatus === 'loading' && <p className="loading-message gis-message" role="status">Se încarcă harta…</p>}
            {mapStatus !== 'loading' && mapStatus !== 'ready' && (
              <div className="error-message gis-message" role="alert">
                <span>{mapStatus}</span>
                <button className="text-button" type="button" onClick={retryMap}>Reîncearcă</button>
              </div>
            )}
            {propertyError && (
              <div className="error-message gis-message" role="alert">
                <span>Proprietățile nu au putut fi afișate pe hartă.</span>
                <button className="text-button" type="button" onClick={retryMap}>Reîncearcă proprietățile</button>
              </div>
            )}
          </>
        )}
      </div>
      {apiKey && <div className="gis-map" ref={containerRef} aria-label="Harta administrativă a României" />}
      {hoveredBoundary?.name && <BoundaryLabel {...hoveredBoundary} />}
      {propertyPopup && createPortal(<PropertyPopup propertyId={propertyPopup.propertyId} />, propertyPopup.content)}
    </section>
  )
}
