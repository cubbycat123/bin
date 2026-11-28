import { useEffect, useRef } from 'react'
import L from 'leaflet'

import { maplibreGL } from '@maplibre/maplibre-gl-leaflet'
import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import streetsStyle from '../maps/streetsStyle'

setWorkerUrl(workerUrl)

// Flat status-coloured chips carrying the reading itself, so a marker is
// still readable with colour removed. Offline has no reading to show and is
// drawn hollow with a dash — see .bin-pin in src/index.css.
function pinIcon(bin, selected) {
  return L.divIcon({
    className: 'bin-pin-anchor',
    html: `<div class="bin-pin bin-pin--${bin.status}${selected ? ' bin-pin--selected' : ''}">${
      bin.status === 'offline' ? 'n/a' : `${Math.round(bin.fillPercentage)}%`
    }</div>`,
    iconSize: [38, 20],
    iconAnchor: [19, 10],
  })
}

/**
 * The live map. A pin opens that bin's own page (`onOpen`). `selectedId` (from
 * /map?bin=…, the "Locate" and "Show on map" links) is highlighted, and the map
 * opens on it.
 */
export default function MapView({ bins, selectedId, onOpen, banner }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markersRef = useRef(new Map())
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const framedRef = useRef(false) // the opening view has been set
  const fitTimerRef = useRef(null)

  // create the map once
  useEffect(() => {
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      minZoom: 2,
      maxZoom: 19,
      maxBounds: [[-85, -Infinity], [85, Infinity]],
      maxBoundsViscosity: 1,
    })
    maplibreGL({ style: streetsStyle }).addTo(map)
    mapRef.current = map

    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(containerRef.current)

    return () => {
      clearTimeout(fitTimerRef.current)
      ro.disconnect()
      map.remove()
      mapRef.current = null
      markersRef.current = new Map()
    }
  }, [])

  // The opening view: on the selected bin, or fitted to the whole fleet. Set
  // once, as soon as there are bins, not at mount: opened straight from its
  // address (/map, a reload, a bookmark) the map mounts before the first bins
  // arrive, and fitting nothing left it as a blank grey square with no view.
  // The fit waits a tick so the container has its real size (fitting a
  // zero-height container zooms out to the whole world). Not animated: nobody
  // needs to watch the opening view arrive, and leaving the map mid-animation
  // made Leaflet's zoom timer fire on a removed map ("Cannot read properties of
  // undefined (reading '_leaflet_pos')").
  useEffect(() => {
    const map = mapRef.current
    if (!map || framedRef.current || bins.length === 0) return
    framedRef.current = true
    const focus = selectedId ? bins.find((b) => b.id === selectedId) : null
    if (focus) {
      map.setView([focus.lat, focus.lng], 17, { animate: false })
      return
    }
    const bounds = L.latLngBounds(bins.map((b) => [b.lat, b.lng]))
    map.setView(bounds.getCenter(), 13, { animate: false }) // sane fallback view immediately
    fitTimerRef.current = setTimeout(() => {
      if (mapRef.current !== map) return
      map.invalidateSize()
      map.fitBounds(bounds.pad(0.15), { maxZoom: 18, animate: false })
    }, 60)
  }, [bins, selectedId])

  // keep markers in sync with bins
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const markers = markersRef.current
    const seen = new Set()

    for (const bin of bins) {
      seen.add(bin.id)
      const selected = bin.id === selectedId
      // What the pin shows. Only a change here rebuilds it: every update used
      // to replace every marker's DOM, which with a few hundred bins made the
      // map stutter on each incoming reading.
      const look = `${bin.status}|${Math.round(bin.fillPercentage)}|${selected}`
      let marker = markers.get(bin.id)
      if (!marker) {
        marker = L.marker([bin.lat, bin.lng], {
          icon: pinIcon(bin, selected),
          title: bin.name,
          zIndexOffset: selected ? 1000 : 0,
        })
        // Leaflet makes each pin focusable, and Enter clicks it.
        marker.on('click', () => onOpenRef.current(bin.id))
        marker.addTo(map)
        marker.look = look
        markers.set(bin.id, marker)
      } else {
        if (marker.look !== look) {
          marker.setIcon(pinIcon(bin, selected))
          marker.setZIndexOffset(selected ? 1000 : 0)
          marker.look = look
        }
        const at = marker.getLatLng()
        if (at.lat !== bin.lat || at.lng !== bin.lng) marker.setLatLng([bin.lat, bin.lng])
      }
    }
    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.remove()
        markers.delete(id)
      }
    }
  }, [bins, selectedId])

  // A different bin picked while the map is already open (the address edited,
  // or Back/Forward between two "Locate" views): go to it.
  const shownSelection = useRef(selectedId)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !framedRef.current || selectedId === shownSelection.current) return
    shownSelection.current = selectedId
    const bin = selectedId ? bins.find((b) => b.id === selectedId) : null
    if (bin) map.setView([bin.lat, bin.lng], Math.max(map.getZoom(), 16), { animate: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="map-container" />
      {banner && <div className="map-banner">{banner}</div>}
      <div className="map-legend">
        <span><i className="dot bg--ok" /> &lt;50% OK</span>
        <span><i className="dot bg--warning" /> 50–85% Warning</span>
        <span><i className="dot bg--full" /> &gt;85% Full</span>
        <span><i className="dot bg--offline" /> Offline</span>
      </div>
    </div>
  )
}
