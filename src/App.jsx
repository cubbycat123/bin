import { lazy, Suspense, useEffect, useRef, useState } from 'react'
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
import ErrorBoundary from './components/ErrorBoundary'
import { FeedBanner } from './components/bits'

const UNDO_MS = 5000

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
  const [actionError, setActionError] = useState(null)

  // "Mark emptied" and "Remove" go to the server and can fail. Without this the
  // button looks like it did nothing and the rejection goes unhandled.
  // Resolves to whether the server accepted it.
  const attempt = (promise, what) =>
    promise.then(
      () => {
        setActionError(null)
        return true
      },
      (err) => {
        setActionError(`${what} failed. ${err.message}`)
        return false
      },
    )

  useEffect(() => dataSource.subscribe(setBins), [])
  useEffect(() => dataSource.subscribeStatus(setStatus), [])

  // "Mark collected" with an undo window, same as the crew worklist. A
  // supervisor's misclick used to record a pickup that never happened, and the
  // reading log is append-only, so it could never be taken back. Now the save
  // waits UNDO_MS; Undo cancels it; leaving or hiding the page sends it at once.
  const [pendingCollect, setPendingCollect] = useState(null) // { id, name }
  const pendingRef = useRef(null) // the same, plus its timer, for the handlers below

  const commitCollect = (p) =>
    attempt(dataSource.markCollected(p.id), `Marking "${p.name}" collected`)

  const takePending = () => {
    const p = pendingRef.current
    if (!p) return null
    clearTimeout(p.timer)
    pendingRef.current = null
    setPendingCollect(null)
    return p
  }

  const collect = (bin) => {
    // One undo at a time: a second click sends the first one now.
    const previous = takePending()
    if (previous) commitCollect(previous)
    const p = { id: bin.id, name: bin.name }
    p.timer = setTimeout(() => {
      if (takePending()) commitCollect(p)
    }, UNDO_MS)
    pendingRef.current = p
    setPendingCollect({ id: p.id, name: p.name })
  }

  const undoCollect = () => takePending()

  // Logging out ends the session, after which a save can't go through: send a
  // pending pickup first.
  const logout = async () => {
    const p = takePending()
    if (p) await commitCollect(p)
    dataSource.logout()
  }

  useEffect(() => {
    const flush = () => {
      const p = takePending()
      if (p) commitCollect(p)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
      flush()
    }
    // takePending/commitCollect only use refs, setters and dataSource.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
  // Demo bins only where the server allows them (off by default in production).
  const openSimulate = status.simulation ? () => setShowSimulate(true) : undefined

  return (
    <div className="app">
      <Sidebar
        view={view}
        onNavigate={setView}
        alertCount={alertCount}
        connection={status.connection}
        onOpenWorklist={onOpenWorklist}
        onLogout={logout}
      />
      <div className="main">
        <Topbar title={title} subtitle={subtitle} bins={bins} onAdd={() => setShowAdd(true)} onSimulate={openSimulate} />
        <div className={view === 'map' && !isEmpty ? 'content content--map' : 'content'}>
          {isEmpty ? (
            <EmptyFleet connection={status.connection} onAdd={() => setShowAdd(true)} onSimulate={openSimulate} />
          ) : (
            <>
              {status.connection === 'offline' && view !== 'map' && <FeedBanner since={status.offlineSince} />}
              {view === 'dashboard' && <Dashboard bins={bins} onSelect={setSelectedId} />}
              {view === 'map' && (
                // The map's code downloads on first use; if that fails, say so
                // here rather than taking the whole dashboard down with it.
                <ErrorBoundary title="The map didn't load">
                  <Suspense fallback={<div role="status">Loading map…</div>}>
                    <MapView
                      bins={bins}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      banner={status.connection === 'offline' ? <FeedBanner since={status.offlineSince} /> : null}
                    />
                  </Suspense>
                </ErrorBoundary>
              )}
              {view === 'alerts' && (
                <AlertsPanel
                  bins={pendingCollect ? bins.filter((b) => b.id !== pendingCollect.id) : bins}
                  onSelect={setSelectedId}
                  onLocate={locate}
                  onCollect={(id) => {
                    const bin = bins.find((b) => b.id === id)
                    if (bin) collect(bin)
                  }}
                />
              )}
              {view === 'route' && <RoutePanel bins={bins} onSelect={setSelectedId} />}
            </>
          )}
        </div>
      </div>

      {selected && (
        <BinDetail
          // A fresh panel per bin, so a half-asked "Remove?" can't carry over.
          key={selected.id}
          bin={selected}
          onClose={() => setSelectedId(null)}
          onCollect={() => collect(selected)}
          collectPending={pendingCollect?.id === selected.id}
          // The panel asks first (on the page, not a browser pop-up). Close it
          // only once the server agrees; if it refuses, the bin is still there.
          onRemove={() => {
            // A pickup still in its undo window would otherwise be sent for a
            // bin that no longer exists, and fail with a confusing error.
            if (pendingRef.current?.id === selected.id) takePending()
            return attempt(dataSource.removeBin(selected.id), `Removing "${selected.name}"`).then((ok) => {
              if (ok) setSelectedId(null)
              return ok
            })
          }}
        />
      )}

      {(actionError || pendingCollect) && (
        <div className="toast-stack">
          {actionError && (
            <div className="action-error" role="alert">
              <span>{actionError}</span>
              <button onClick={() => setActionError(null)}>Dismiss</button>
            </div>
          )}
          {pendingCollect && (
            <div className="action-toast" role="status" key={pendingCollect.id}>
              <span>
                <b>{pendingCollect.name}</b> marked collected
              </span>
              <button onClick={undoCollect}>Undo</button>
              <span className="action-toast-bar" />
            </div>
          )}
        </div>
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
