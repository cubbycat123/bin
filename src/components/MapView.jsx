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

export default function MapView({ bins, selectedId, onSelect, banner }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markersRef = useRef(new Map())
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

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
      ro.disconnect()
      map.remove()
      mapRef.current = null
      markersRef.current = new Map()
    }
  }, [])

  // fit to the fleet once on mount — after a tick, so the container has its
  // real size (fitting a zero-height container zooms out to the whole world).
  // Not animated: nobody needs to watch the opening view arrive, and leaving
  // the map mid-animation made Leaflet's zoom timer fire on a removed map
  // ("Cannot read properties of undefined (reading '_leaflet_pos')").
  useEffect(() => {
    const map = mapRef.current
    if (!map || bins.length === 0) return
    const bounds = L.latLngBounds(bins.map((b) => [b.lat, b.lng]))
    map.setView(bounds.getCenter(), 13) // sane fallback view immediately
    const t = setTimeout(() => {
      map.invalidateSize()
      map.fitBounds(bounds.pad(0.15), { maxZoom: 18, animate: false })
    }, 60)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
        marker = L.marker([bin.lat, bin.lng], { icon: pinIcon(bin, selected), title: bin.name })
        marker.on('click', () => onSelectRef.current(bin.id))
        marker.addTo(map)
        marker.look = look
        markers.set(bin.id, marker)
      } else {
        if (marker.look !== look) {
          marker.setIcon(pinIcon(bin, selected))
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

  // pan to a bin when it gets selected (e.g. "Locate" from the alerts panel)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !selectedId) return
    const bin = bins.find((b) => b.id === selectedId)
    if (bin) map.panTo([bin.lat, bin.lng])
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
