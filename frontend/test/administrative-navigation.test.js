import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { bindAdministrativeNavigation } from '../src/gis/administrative-navigation.js'

function fixture(t) {
  const handlers = new Map()
  const calls = []
  const hovered = []
  const highlights = []
  const zooms = []
  const levels = []
  const markerBoundaries = new Map()
  let concurrent = 0
  let maxConcurrent = 0
  let cursorRemovals = 0
  const countyView = layerView('counties')
  const municipalityView = layerView('municipalities')
  function layerView(id) {
    return {
      layer: { id, visible: false, queryFeatures: async () => ({ features: [] }) },
      highlight(feature) {
        const handle = { feature, removed: false, remove() { this.removed = true } }
        highlights.push(handle)
        return handle
      },
    }
  }
  const view = {
    scale: 1000, stationary: true, interacting: false, resolution: 1,
    center: { x: 0, y: 0 }, width: 800, height: 600,
    highlights: { add() {} },
    on(name, callback) {
      handlers.set(name, callback)
      return { remove: () => handlers.delete(name) }
    },
    hitTest(event, options) {
      concurrent++
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      const deferred = Promise.withResolvers()
      calls.push({ event, options, ...deferred })
      return deferred.promise.finally(() => concurrent--)
    },
    acquireCursor: () => ({ remove: () => cursorRemovals++ }),
    toMap: () => ({ x: 0, y: 0 }),
    async goTo(extent) {
      zooms.push(extent)
      view.scale /= 4
      municipalityView.layer.visible = true
    },
  }
  const propertyMarkers = {
    layer: { id: 'markers' },
    boundaryFor: marker => markerBoundaries.get(marker),
    setLevel: level => levels.push(level),
  }
  const dispose = bindAdministrativeNavigation(view, {
    countyView, municipalityView, propertyMarkers, detailScale: 500,
    onDetailChange() {}, onHover: value => hovered.push(value),
  })
  t.after(dispose)
  hovered.length = 0
  const emit = (name, event = {}) => handlers.get(name)?.({ type: name, x: 1, y: 1, ...event })
  const result = (feature, layer = countyView.layer) => ({
    results: feature ? [{ type: 'graphic', layer, graphic: feature }] : [],
  })
  return {
    calls, view, countyView, municipalityView, propertyMarkers, markerBoundaries,
    handlers, hovered, highlights, zooms, levels, emit, result, dispose,
    move: x => emit('pointer-move', { x }),
    maxConcurrent: () => maxConcurrent,
    cursorRemovals: () => cursorRemovals,
  }
}

function feature(id = 1, attributes = {}) {
  return {
    attributes: { name: `Region ${id}`, countyCode: 1, natCode: id, ...attributes },
    getObjectId: () => id,
    geometry: { extent: { expand: factor => ({ id, factor }) } },
  }
}

test('continuous movement keeps one lookup active, processes the latest position, and delivers updates', async t => {
  const f = fixture(t)
  const running = f.move(1)
  await f.move(2)
  await f.move(3)
  assert.equal(f.calls.length, 1)
  f.calls[0].resolve(f.result(feature(1)))
  await setImmediate()
  assert.equal(f.hovered.at(-1).name, 'Region 1')
  assert.equal(f.calls.length, 2)
  assert.equal(f.calls[1].event.x, 3)
  assert.deepEqual(f.calls[1].options.include, [f.countyView.layer, f.propertyMarkers.layer])
  f.calls[1].resolve(f.result(feature(3)))
  await running
  assert.equal(f.hovered.at(-1).name, 'Region 3')
  assert.equal(f.maxConcurrent(), 1)
})

test('an empty or rejected lookup retains the newest queued position and recovers', async t => {
  for (const fail of [false, true]) await t.test(fail ? 'rejected' : 'empty', async t => {
    const f = fixture(t)
    const running = f.move(1)
    await f.move(2)
    if (fail) f.calls[0].reject(new Error('lookup unavailable'))
    else f.calls[0].resolve(f.result(null))
    await setImmediate()
    assert.equal(f.calls.length, 2)
    assert.equal(f.calls[1].event.x, 2)
    f.calls[1].resolve(f.result(feature(2)))
    await running
    const next = f.move(3)
    assert.equal(f.calls.length, 3)
    f.calls[2].resolve(f.result(feature(3)))
    await next
    assert.equal(f.hovered.at(-1).name, 'Region 3')
    assert.equal(f.maxConcurrent(), 1)
  })
})

test('leaving, dragging, or zoom input invalidates pending and in-flight hover work', async t => {
  for (const event of ['pointer-leave', 'drag', 'mouse-wheel', 'double-click']) await t.test(event, async t => {
    const f = fixture(t)
    const running = f.move(1)
    await f.move(2)
    f.emit(event)
    f.calls[0].resolve(f.result(feature()))
    await running
    assert.equal(f.calls.length, 1)
    assert.equal(f.hovered.filter(Boolean).length, 0)
    assert.equal(f.highlights.length, 0)
  })
})

test('re-entry while an invalidated lookup is running processes only the new entry', async t => {
  const f = fixture(t)
  const running = f.move(1)
  f.emit('pointer-leave')
  await f.move(2)
  f.calls[0].resolve(f.result(feature(1)))
  await setImmediate()
  assert.equal(f.hovered.filter(Boolean).length, 0)
  f.calls[1].resolve(f.result(feature(2)))
  await running
  assert.deepEqual(f.hovered.filter(Boolean).map(h => h.name), ['Region 2'])
  assert.equal(f.maxConcurrent(), 1)
})

test('viewport movement and layer changes suppress obsolete results and queued coordinates', async t => {
  for (const change of ['stationary', 'interacting', 'layer']) await t.test(change, async t => {
    const f = fixture(t)
    const running = f.move(1)
    await f.move(2)
    if (change === 'stationary') f.view.stationary = false
    if (change === 'interacting') f.view.interacting = true
    if (change === 'layer') {
      f.view.scale = 250
      f.municipalityView.layer.visible = true
    }
    f.calls[0].resolve(f.result(feature()))
    await running
    assert.equal(f.calls.length, 1)
    assert.equal(f.hovered.filter(Boolean).length, 0)
    f.view.stationary = true
    f.view.interacting = false
    f.view.scale = 1000
    const next = f.move(3)
    f.calls[1].resolve(f.result(feature(3)))
    await next
    assert.equal(f.hovered.at(-1).name, 'Region 3')
  })
})

test('teardown removes handlers and prevents late hover effects', async t => {
  const f = fixture(t)
  const running = f.move(1)
  await f.move(2)
  f.dispose()
  const previous = f.hovered.length
  f.calls[0].resolve(f.result(feature()))
  await running
  assert.equal(f.hovered.length, previous)
  assert.equal(f.calls.length, 1)
  assert.equal(f.handlers.size, 0)
  assert.equal(f.highlights.length, 0)
})

test('touch input neither starts hover lookups nor preserves obsolete mouse results', async t => {
  const f = fixture(t)
  await f.emit('pointer-move', { native: { pointerType: 'touch' } })
  assert.equal(f.calls.length, 0)
  const running = f.move(1)
  await f.emit('pointer-move', { native: { pointerType: 'touch' } })
  f.calls[0].resolve(f.result(feature()))
  await running
  assert.equal(f.hovered.filter(Boolean).length, 0)
})

test('hover reuses highlight handles and clears highlight and cursor on leave', async t => {
  const f = fixture(t)
  for (let i = 0; i < 2; i++) {
    const running = f.move(i)
    f.calls[i].resolve(f.result(feature()))
    await running
  }
  assert.equal(f.highlights.length, 1)
  const running = f.move(3)
  f.calls[2].resolve(f.result(feature(3)))
  await running
  assert.equal(f.highlights.length, 2)
  assert.equal(f.highlights[0].removed, true)
  f.emit('pointer-leave')
  assert.equal(f.highlights[1].removed, true)
  assert.equal(f.cursorRemovals(), 1)
})

test('property count markers retain boundary priority; individual pins do not navigate', async t => {
  const f = fixture(t)
  const marker = feature(99)
  const boundary = feature(2)
  f.markerBoundaries.set(marker, boundary)
  const running = f.move(1)
  f.calls[0].resolve({ results: [
    ...f.result(feature(1)).results,
    ...f.result(marker, f.propertyMarkers.layer).results,
  ] })
  await running
  assert.equal(f.hovered.at(-1).name, 'Region 2')
  const click = f.emit('click')
  f.calls[1].resolve(f.result(marker, f.propertyMarkers.layer))
  await click
  assert.deepEqual(f.zooms[0], { id: 2, factor: 1.16 })
  const pin = f.emit('click')
  f.calls[2].resolve(f.result(feature(100), f.propertyMarkers.layer))
  await pin
  assert.equal(f.zooms.length, 1)
})

test('click navigation invalidates hover and blocks new hover while selecting', async t => {
  const f = fixture(t)
  const running = f.move(1)
  await f.move(2)
  const click = f.emit('click')
  await f.move(3)
  assert.equal(f.calls.length, 2)
  f.calls[0].resolve(f.result(feature()))
  await running
  assert.equal(f.hovered.filter(Boolean).length, 0)
  f.calls[1].resolve(f.result(feature(2)))
  await click
  assert.deepEqual(f.zooms, [{ id: 2, factor: 1.16 }])
})

test('UAT navigation retains county filtering and focused-UAT labels without highlighting', async t => {
  const f = fixture(t)
  const countyClick = f.emit('click')
  f.calls[0].resolve(f.result(feature()))
  await countyClick
  const wrongCounty = f.move(2)
  f.calls[1].resolve(f.result(feature(2, { countyCode: 2 }), f.municipalityView.layer))
  await wrongCounty
  assert.equal(f.hovered.filter(Boolean).length, 0)
  const beforeFocus = f.move(3)
  f.calls[2].resolve(f.result(feature(3), f.municipalityView.layer))
  await beforeFocus
  assert.equal(f.highlights.length, 1)
  const uatClick = f.emit('click')
  f.calls[3].resolve(f.result(feature(3), f.municipalityView.layer))
  await uatClick
  assert.deepEqual(f.levels.at(-1), { kind: 'municipality', countyCode: 1, municipalityCode: 3 })
  const afterFocus = f.move(4)
  f.calls[4].resolve(f.result(feature(4), f.municipalityView.layer))
  await afterFocus
  assert.equal(f.hovered.at(-1).name, 'Region 4')
  assert.equal(f.highlights.length, 1)
  assert.equal(f.highlights[0].removed, true)
})
