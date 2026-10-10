// The app's data layer, in one import.
//
// Every component talks to `dataSource` rather than reaching for the module
// underneath, so the transport stays swappable — but there is only one
// implementation now: src/sensorApi.js, backed by the live backend in
// server/. The backend carries both real readings and explicitly labelled
// simulation readings over the same live connection.
export { sensorApi as dataSource } from './sensorApi'
