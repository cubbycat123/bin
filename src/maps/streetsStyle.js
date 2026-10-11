// Deliberately small OpenMapTiles style: streets and addresses, no POI icons.
// OpenFreeMap serves the public OSM data without an account or API key.
const source = 'openmaptiles'
const name = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]
const font = ['Noto Sans Regular']
const labelPaint = {
  'text-color': '#555d62',
  'text-halo-color': '#ffffff',
  'text-halo-width': 1.5,
}
const roads = ['all', ['==', ['geometry-type'], 'LineString'],
  ['match', ['get', 'class'],
    ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path'], true, false]]
const roadWidth = ['interpolate', ['linear'], ['zoom'], 5, 0.5, 12, 2, 16, 8, 19, 24]

export default {
  version: 8,
  name: 'BinSight streets and addresses',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { [source]: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f3f4f2' } },
    { id: 'parks', type: 'fill', source, 'source-layer': 'park',
      paint: { 'fill-color': '#e5eddf', 'fill-opacity': 0.6 } },
    { id: 'water', type: 'fill', source, 'source-layer': 'water',
      paint: { 'fill-color': '#dbe7ed' } },
    { id: 'waterways', type: 'line', source, 'source-layer': 'waterway',
      paint: { 'line-color': '#dbe7ed', 'line-width': 1.5 } },
    { id: 'buildings', type: 'fill', source, 'source-layer': 'building', minzoom: 13,
      paint: { 'fill-color': '#e1e4e1', 'fill-outline-color': '#cdd2ce' } },
    { id: 'road-outline', type: 'line', source, 'source-layer': 'transportation', filter: roads,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#d3d8d7', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 3, 16, 10, 19, 26] } },
    { id: 'roads', type: 'line', source, 'source-layer': 'transportation', filter: roads,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': roadWidth } },
    { id: 'street-names', type: 'symbol', source, 'source-layer': 'transportation_name', minzoom: 11,
      filter: roads,
      layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': font,
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 17, 14] },
      paint: labelPaint },
    { id: 'house-numbers', type: 'symbol', source, 'source-layer': 'housenumber', minzoom: 16,
      layout: { 'text-field': ['get', 'housenumber'], 'text-font': font, 'text-size': 11 },
      paint: labelPaint },
    // City names help orient the overview; hide them at street level. No dots.
    { id: 'city-names', type: 'symbol', source, 'source-layer': 'place', minzoom: 4, maxzoom: 13,
      filter: ['match', ['get', 'class'], ['city', 'town'], true, false],
      layout: { 'text-field': name, 'text-font': font, 'text-size': 14 },
      paint: labelPaint },
  ],
}
