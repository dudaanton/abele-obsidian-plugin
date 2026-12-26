import { t } from '@/i18n'
import 'maplibre-gl/dist/maplibre-gl.css'
import { getIcon } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { mapStyleUrl } from './mapStyles'
import { formatLatLon, reverseGeocode } from '@/services/GeoService'
import { mapBounds, type MapConfig, type MapPoint } from './mapConfig'
import { MapLocationControl } from './mapLocationControl'
import { AbeleMapControls } from './mapControls'
import { loadMaplibre } from './loadMaplibre'
import MapPlacePopup from '@/components/map/MapPlacePopup.vue'
import type { PlaceState } from '@/components/map/placeState'
import { renderKit, unrenderKit } from '@/components/obsidian/mount'

/**
 * The map itself: MapLibre, on tiles that cost the person nothing.
 *
 * OpenFreeMap serves the vector tiles with no key, no account and no stated limit, and asks
 * only for the attribution MapLibre draws by itself — which is why a map works on a fresh
 * install with nothing configured. A style URL in the settings replaces it for anyone who
 * would rather pay their own provider.
 *
 * MapLibre's ESM assets are embedded once and evaluated on first use. Main and worker
 * share the same source Blob; its CSS remains part of Obsidian's plugin stylesheet.
 */

export interface MapHandle {
  destroy(): void
  snapshot?: (signal: AbortSignal) => Promise<{ src: string; attribution: string } | undefined>
}

interface MapFeature {
  sourceLayer?: string
  properties?: Record<string, unknown> | null
}

export interface MapFeatureInfo {
  title: string
  details: string[]
}

const textProperty = (properties: Record<string, unknown>, ...names: string[]): string => {
  for (const name of names) {
    const value = properties[name]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return ''
}

/** The useful part of an OpenMapTiles feature, without exposing its tile metadata to a person. */
export function mapFeatureInfo(feature: MapFeature): MapFeatureInfo | null {
  const properties = feature.properties || {}
  const name = textProperty(properties, 'name', 'name_en', 'name:latin', 'name:nonlatin')
  const street = textProperty(properties, 'addr:street', 'street')
  const number = textProperty(properties, 'addr:housenumber', 'housenumber', 'house_number')
  const address =
    textProperty(properties, 'address', 'addr:full') || [street, number].filter(Boolean).join(' ')
  const kind = textProperty(properties, 'subclass', 'class', 'type')
  const title = name || address
  if (!title) return null

  const details = [address && address !== title ? address : '', kind]
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index)
  return { title, details }
}

function featurePriority(feature: MapFeature): number {
  return (
    {
      poi: 50,
      housenumber: 40,
      building: 30,
      place: 20,
      aerodrome_label: 20,
      transportation_name: 10,
    }[feature.sourceLayer || ''] || 0
  )
}

function isDark(el: HTMLElement): boolean {
  const doc = el.ownerDocument || document
  return doc.body.classList.contains('theme-dark')
}

export function styleFor(config: MapConfig, el: HTMLElement): string {
  if (config.style) return config.style

  const settings = AbeleConfig.getInstance()
  return mapStyleUrl(settings.mapStyle, settings.mapStyleUrl, isDark(el))
}

function accent(el: HTMLElement): string {
  const doc = el.ownerDocument || document
  const colour = doc.defaultView
    ?.getComputedStyle(doc.body)
    .getPropertyValue('--color-accent')
    .trim()
  return colour || '#e5484d'
}

/**
 * A pin, in the shape the rest of the plugin's UI would draw it.
 *
 * A plain point is the small teardrop. A point that says what it is — a glyph, or a stop's
 * number or letter — becomes a round badge carrying it, so a café, a hotel and the third stop
 * read apart without opening each one. A glyph Obsidian does not have falls back to the
 * teardrop rather than an empty disc.
 */
function markerElement(el: HTMLElement, point: MapPoint, colour: string): HTMLElement {
  const doc = el.ownerDocument || document
  const pin = doc.win.createDiv()
  pin.className = 'abele-map__pin'
  pin.style.backgroundColor = colour

  const glyph = point.icon ? getIcon(point.icon) : null
  if (glyph) {
    pin.addClass('mod-badge')
    pin.appendChild(glyph)
  } else if (point.mark) {
    pin.addClass('mod-badge')
    pin.setText(point.mark)
  }
  return pin
}

/**
 * Draws the map and hands back the way to take it down again.
 *
 * Asynchronous because the embedded ESM assets load on first use. Callers torn down before
 * it resolves dispose their handle; plugin unload also invalidates an import still pending.
 */
export async function renderMap(el: HTMLElement, config: MapConfig): Promise<MapHandle> {
  const maplibre = await loadMaplibre()

  let disposed = false
  const dark = isDark(el)
  const map = new maplibre.Map({
    container: el,
    style: styleFor(config, el),
    center: config.center ? [config.center.lon, config.center.lat] : [0, 0],
    zoom: config.zoom ?? 12,
    interactive: config.interactive,
    // A map inside a scrolling chat or note should not trap a one-finger phone gesture.
    cooperativeGestures: config.interactive,
    attributionControl: { compact: true },
  })

  const colour = accent(el)

  if (config.interactive) {
    // The plugin's own column of glyphs; the location control only places the dot and circle.
    const location = new MapLocationControl(el, maplibre, false)
    map.addControl(location, 'top-right')
    map.addControl(new AbeleMapControls(el, location), 'top-right')
    map.addControl(new maplibre.ScaleControl({ maxWidth: 100, unit: 'metric' }), 'top-left')
  }

  for (const point of config.points) {
    const pin = markerElement(el, point, point.color || colour)
    const marker = new maplibre.Marker({ element: pin })
      .setLngLat([point.lon, point.lat])
      .addTo(map)

    if (point.label) {
      // A text node is an anonymous flex item and cannot be allowed to shrink around the
      // host's close button. Keep the label in an explicit, safely populated wrapper.
      const label = (el.ownerDocument || document).win.createDiv({
        cls: 'abele-map__label',
        text: point.label,
      })
      marker.setPopup(new maplibre.Popup({ offset: 12 }).setDOMContent(label))
    }
    // MapLibre normally toggles via the map's delegated click. Keep the press away from
    // the base-map lookup, but explicitly preserve that popup action before stopping it.
    pin.addEventListener('click', (event) => {
      marker.togglePopup()
      event.stopPropagation()
    })
  }

  let lookup = 0
  let placePopup: InstanceType<typeof maplibre.Popup> | null = null

  if (config.interactive) {
    map.on('click', (event) => {
      void (async () => {
        const mine = ++lookup
        const coordinates = formatLatLon(event.lngLat.lat, event.lngLat.lng)
        const features = map
          .queryRenderedFeatures(event.point)
          .filter((feature) => !String(feature.layer?.id || '').startsWith('abele-line-'))
          .sort((a, b) => featurePriority(b) - featurePriority(a))

        const first = features[0]
        const fromTile = features.map(mapFeatureInfo).find((info) => info !== null) ?? null
        // POIs carry their names in the vector tile. Bare building polygons generally do not;
        // reverse lookup turns the clicked shape into the house address a person expected.
        const needsLookup =
          !fromTile || ['building', 'housenumber'].includes(first?.sourceLayer || '')

        placePopup?.remove()
        // One element per popup, filled with the kit's popup and patched as the lookup goes:
        // synchronously, so MapLibre measures a filled popup when it places it.
        const content = (el.ownerDocument || document).win.createDiv({ cls: 'abele-map__place' })
        const show = (place: PlaceState) =>
          renderKit(content, MapPlacePopup, { place, coordinates })
        show(needsLookup ? { kind: 'loading' } : { kind: 'place', ...fromTile })
        const popup = new maplibre.Popup({ closeButton: true, offset: 8 })
          .setLngLat(event.lngLat)
          .setDOMContent(content)
          .addTo(map)
        // By its button, by the next press or with the map.
        popup.on('close', () => unrenderKit(content))
        placePopup = popup

        if (!needsLookup) return

        try {
          const place = await reverseGeocode({ lat: event.lngLat.lat, lon: event.lngLat.lng })
          if (disposed || mine !== lookup || placePopup !== popup) return
          show({
            kind: 'place',
            title: place?.name || t('screens.mapPlace.selected'),
            details: [place?.address || '', place?.kind || ''].filter(Boolean),
          })
        } catch {
          if (disposed || mine !== lookup || placePopup !== popup) return
          show({ kind: 'unavailable' })
        }
        // The same element handed back, so MapLibre places the popup again for its new size.
        popup.setDOMContent(content)
      })()
    })

    map.on('mousemove', (event) => {
      const feature = map
        .queryRenderedFeatures(event.point)
        .find((candidate) => featurePriority(candidate) > 0)
      map.getCanvas().style.cursor = feature ? 'pointer' : ''
    })
  }

  map.on('load', () => {
    if (disposed) return
    // MapLibre opens its compact notice on load, a line of words over the map's foot. It starts
    // folded to its glyph instead, the source a press away, as the free tiles ask.
    el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')

    config.lines.forEach((line, index) => {
      const id = `abele-line-${index}`
      map.addSource(id, {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: line.points.map((p: MapPoint) => [p.lon, p.lat]),
          },
        },
      })
      map.addLayer({
        id,
        type: 'line',
        source: id,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': line.color || colour,
          'line-width': 4,
          'line-opacity': 0.85,
        },
      })
    })
  })

  // Fit to what there is, unless the block said where to look. A route drawn at the default
  // zoom would otherwise show a street in the middle of it and nothing else.
  const bounds = mapBounds(config)
  if (bounds && !config.center) {
    if (bounds.min.lat === bounds.max.lat && bounds.min.lon === bounds.max.lon) {
      map.setCenter([bounds.min.lon, bounds.min.lat])
      map.setZoom(config.zoom ?? 15)
    } else {
      map.fitBounds(
        [
          [bounds.min.lon, bounds.min.lat],
          [bounds.max.lon, bounds.max.lat],
        ],
        { padding: 40, animate: false, maxZoom: config.zoom ?? 16 }
      )
    }
  }

  return {
    snapshot(signal) {
      if (disposed || dark || signal.aborted || !map.loaded()) return Promise.resolve(undefined)
      return new Promise((resolve) => {
        const finish = (picture?: { src: string; attribution: string }) => {
          map.off('render', capture)
          map.off('remove', cancel)
          signal.removeEventListener('abort', cancel)
          resolve(picture)
        }
        const cancel = () => finish()
        const capture = () => {
          try {
            const canvas = map.getCanvas()
            let picture = canvas
            // The markers are DOM overlays, so add their positions to the captured frame.
            if (config.points.length && canvas.clientWidth && canvas.clientHeight) {
              const copy = el.ownerDocument.win.createEl('canvas')
              copy.width = canvas.width
              copy.height = canvas.height
              const context = copy.getContext('2d')
              if (context) {
                context.drawImage(canvas, 0, 0)
                context.scale(
                  canvas.width / canvas.clientWidth,
                  canvas.height / canvas.clientHeight
                )
                for (const point of config.points) {
                  const position = map.project([point.lon, point.lat])
                  context.beginPath()
                  context.arc(position.x, position.y, 5, 0, 2 * Math.PI)
                  context.fillStyle = point.color || colour
                  context.fill()
                  context.strokeStyle = '#fff'
                  context.stroke()
                }
                picture = copy
              }
            }
            finish({
              src: picture.toDataURL('image/png'),
              attribution:
                el.querySelector('.maplibregl-ctrl-attrib-inner')?.textContent?.trim() ?? '',
            })
          } catch (error) {
            console.debug('Abele: current map viewport could not be captured', error)
            finish()
          }
        }
        map.on('render', capture)
        map.on('remove', cancel)
        signal.addEventListener('abort', cancel, { once: true })
        map.triggerRepaint()
      })
    },
    destroy() {
      disposed = true
      lookup++
      placePopup?.remove()
      map.remove()
    },
  }
}
