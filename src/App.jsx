import { lazy, Suspense, useEffect, useState } from 'react'
// One data layer: the live backend, via src/dataSource.js -> src/sensorApi.js.
import { dataSource } from './dataSource'
import { needsAttention } from './status'
import Sidebar from './components/Sidebar'
import Topbar from './components/Topbar'
import Dashboard from './components/Dashboard'
const MapView = lazy(() => import('./components/MapView'))
import AlertsPanel from './components/AlertsPanel'
import RoutePanel from './components/RoutePanel'
import BinDetail from './components/BinDetail'
import AddBinModal from './components/AddBinModal'
import EmptyFleet from './components/EmptyFleet'
import SimulateModal from './components/SimulateModal'

const VIEW_TITLES = {
  dashboard: ['Network overview', 'Every monitored bin at a glance'],
  map: ['Live map', 'Fill levels across the network'],
  alerts: ['Alerts', 'What needs attention right now'],
  route: ["Today's route", 'Suggested pickups, worst first'],
}

export default function App({ onOpenWorklist }) {
  const [bins, setBins] = useState(() => dataSource.getBins())
  const [status, setStatus] = useState(() => dataSource.getStatus())
  const [view, setView] = useState('dashboard')
  const [selectedId, setSelectedId] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [showSimulate, setShowSimulate] = useState(false)

  useEffect(() => dataSource.subscribe(setBins), [])
  useEffect(() => dataSource.subscribeStatus(setStatus), [])

  const selected = bins.find((b) => b.id === selectedId) ?? null
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null)
  }, [selectedId, selected])

  const alertCount = bins.filter(needsAttention).length

  const locate = (id) => {
    setView('map')
    setSelectedId(id)
  }

  const [title, subtitle] = VIEW_TITLES[view]

  // Nothing to render in any view until a device has reported. Held back until
  // the first response lands so the empty state doesn't flash on every load.
  const isEmpty = bins.length === 0 && (status.loaded || status.connection === 'offline')

  return (
    <div className="app">
      <Sidebar
        view={view}
        onNavigate={setView}
        alertCount={alertCount}
        connection={status.connection}
        onOpenWorklist={onOpenWorklist}
      />
      <div className="main">
        <Topbar title={title} subtitle={subtitle} bins={bins} onAdd={() => setShowAdd(true)} onSimulate={() => setShowSimulate(true)} />
        <div className={view === 'map' && !isEmpty ? 'content content--map' : 'content'}>
          {isEmpty ? (
            <EmptyFleet connection={status.connection} onAdd={() => setShowAdd(true)} onSimulate={() => setShowSimulate(true)} />
          ) : (
            <>
              {view === 'dashboard' && <Dashboard bins={bins} onSelect={setSelectedId} />}
              {view === 'map' && (
                <Suspense fallback={<div role="status">Loading map…</div>}><MapView bins={bins} selectedId={selectedId} onSelect={setSelectedId} /></Suspense>
              )}
              {view === 'alerts' && (
                <AlertsPanel
                  bins={bins}
                  onSelect={setSelectedId}
                  onLocate={locate}
                  onCollect={(id) => dataSource.markCollected(id)}
                />
              )}
              {view === 'route' && <RoutePanel bins={bins} onSelect={setSelectedId} />}
            </>
          )}
        </div>
      </div>

      {selected && (
        <BinDetail
          bin={selected}
          onClose={() => setSelectedId(null)}
          onCollect={() => dataSource.markCollected(selected.id)}
          onRemove={() => {
            if (window.confirm(`Remove "${selected.name}" from the network?`)) {
              dataSource.removeBin(selected.id)
              setSelectedId(null)
            }
          }}
        />
      )}

      {showSimulate && (
        <SimulateModal
          onClose={() => setShowSimulate(false)}
          onCreate={(count) => dataSource.createSimulations(count).then(() => setShowSimulate(false))}
        />
      )}

      {showAdd && (
        <AddBinModal
          onClose={() => setShowAdd(false)}
          onAdd={(fields) =>
            dataSource.addBin(fields).then((bin) => {
              setShowAdd(false)
              setSelectedId(bin.id)
            })
          }
        />
      )}
    </div>
  )
}
