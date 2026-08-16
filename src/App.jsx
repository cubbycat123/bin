import { useEffect, useState } from 'react'
// dataSource picks simulator.js or sensorApi.js based on VITE_DATA_SOURCE —
// see src/dataSource.js. Everything below talks to `dataSource`, never to
// either module directly, so this file doesn't change when hardware arrives.
import { dataSource } from './dataSource'
import { needsAttention } from './status'
import Sidebar from './components/Sidebar'
import Topbar from './components/Topbar'
import Dashboard from './components/Dashboard'
import MapView from './components/MapView'
import AlertsPanel from './components/AlertsPanel'
import RoutePanel from './components/RoutePanel'
import BinDetail from './components/BinDetail'
import AddBinModal from './components/AddBinModal'

const VIEW_TITLES = {
  dashboard: ['Network overview', 'Every monitored bin at a glance'],
  map: ['Live map', 'Fill levels across the network'],
  alerts: ['Alerts', 'What needs attention right now'],
  route: ["Today's route", 'Suggested pickups, worst first'],
}

export default function App({ onOpenWorklist }) {
  const [bins, setBins] = useState(() => dataSource.getBins())
  const [view, setView] = useState('dashboard')
  const [selectedId, setSelectedId] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => dataSource.subscribe(setBins), [])

  const selected = bins.find((b) => b.id === selectedId) ?? null
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null)
  }, [selectedId, selected])

  const alertCount = bins.filter(needsAttention).length

  const togglePaused = () => {
    dataSource.setPaused(!paused)
    setPaused(!paused)
  }

  const locate = (id) => {
    setView('map')
    setSelectedId(id)
  }

  const [title, subtitle] = VIEW_TITLES[view]

  return (
    <div className="app">
      <Sidebar
        view={view}
        onNavigate={setView}
        alertCount={alertCount}
        paused={paused}
        onTogglePaused={togglePaused}
        onOpenWorklist={onOpenWorklist}
      />
      <div className="main">
        <Topbar title={title} subtitle={subtitle} bins={bins} onAdd={() => setShowAdd(true)} />
        <div className={view === 'map' ? 'content content--map' : 'content'}>
          {view === 'dashboard' && <Dashboard bins={bins} onSelect={setSelectedId} />}
          {view === 'map' && (
            <MapView bins={bins} selectedId={selectedId} onSelect={setSelectedId} />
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

      {showAdd && (
        <AddBinModal
          onClose={() => setShowAdd(false)}
          onAdd={(fields) => {
            // addBin returns synchronously from the simulator but a Promise
            // from the live API (it's a POST) — Promise.resolve() handles both.
            Promise.resolve(dataSource.addBin(fields)).then((bin) => {
              setShowAdd(false)
              setSelectedId(bin.id)
            })
          }}
        />
      )}
    </div>
  )
}
