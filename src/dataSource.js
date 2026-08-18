// The app's data layer, in one import.
//
// Every component talks to `dataSource` rather than reaching for the module
// underneath, so the transport stays swappable — but there is only one
// implementation now: src/sensorApi.js, backed by the live backend in
// server/. No demo mode, no fake bins, no env switch. A bin appears here
// because a device was provisioned for it, and its numbers move because that
// device reported a reading.
export { sensorApi as dataSource } from './sensorApi'
