import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
// One data layer: the live backend, via src/dataSource.js -> src/sensorApi.js.
import { dataSource } from './dataSource'
import { needsAttention } from './status'
import { back, navigate, previousPath, scrollForThisPage, trackScroll } from './router'
import { PAGES, binPath } from './pages'
import { useDocumentTitle } from './hooks'
import Sidebar from './components/Sidebar'
import Topbar from './components/Topbar'
import Dashboard from './components/Dashboard'
// The map and a bin's page (with its chart library) are the heaviest code in
// the app and are downloaded on first use, so the first screen, and a crew
// phone that only ever shows the worklist, load without them.
const MapView = lazy(() => import('./components/MapView'))
const BinPage = lazy(() => import('./components/BinPage'))
import AlertsPanel from './components/AlertsPanel'
import RoutePanel from './components/RoutePanel'
import { MissingBin } from './components/PageBack'
import AddBinModal from './components/AddBinModal'
import EmptyFleet from './components/EmptyFleet'
import SimulateModal from './components/SimulateModal'
import ErrorBoundary from './components/ErrorBoundary'
import NotFound from './components/NotFound'
import { FeedBanner } from './components/bits'

const UNDO_MS = 5000

/**
 * The supervisor's app: one page per address (see src/router.jsx). The shell
 * (sidebar, top bar, live bin cache, the pending "Mark collected") stays put
 * while the page inside it changes, so an undo window survives going from a
 * bin's page back to the list.
 */
export default function App({ route }) {
  const [bins, setBins] = useState(() => dataSource.getBins())
  const [status, setStatus] = useState(() => dataSource.getStatus())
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

  // --- which page, and what it's called ------------------------------------

  const { page } = route
  const bin = page === 'bin' ? (bins.find((b) => b.id === route.params.id) ?? null) : null
  const [title, subtitle] =
    page === 'bin'
      ? bin
        ? [bin.name, bin.address]
        : [status.loaded ? 'Bin not found' : 'Loading bin…', '']
      : [PAGES[page].title, PAGES[page].subtitle]
  useDocumentTitle(title)

  // A new page starts at its top; Back/Forward put the old one back where it
  // was scrolled. After the first page, focus moves to the new page's heading
  // so a screen reader announces it (a link click otherwise leaves focus on a
  // link that no longer exists).
  const contentRef = useRef(null)
  const headingRef = useRef(null)
  const firstPage = useRef(true)
  useEffect(() => trackScroll(() => contentRef.current?.scrollTop ?? 0), [])
  const pageKey = page === 'bin' ? `bin:${route.params.id}` : page
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = scrollForThisPage()
    if (firstPage.current) {
      firstPage.current = false
      return
    }
    headingRef.current?.focus({ preventScroll: true })
  }, [pageKey])

  const alertCount = bins.filter(needsAttention).length

  // Nothing to render in any list until a device has reported. Held back until
  // the first response lands so the empty state doesn't flash on every load.
  const isEmpty = bins.length === 0 && (status.loaded || status.connection === 'offline')
  // Demo bins only where the server allows them (off by default in production).
  const openSimulate = status.simulation ? () => setShowSimulate(true) : undefined
  const banner = status.connection === 'offline' ? <FeedBanner since={status.offlineSince} /> : null
  const collectById = (id) => {
    const target = bins.find((b) => b.id === id)
    if (target) collect(target)
  }

  // The bin's page is gone once it's removed: go back to wherever it was opened
  // from, rather than leave a "not found" page in Back's way.
  const removeBin = (target) => {
    // A pickup still in its undo window would otherwise be sent for a bin that
    // no longer exists, and fail with a confusing error.
    if (pendingRef.current?.id === target.id) takePending()
    return attempt(dataSource.removeBin(target.id), `Removing "${target.name}"`).then((ok) => {
      if (ok) {
        if (previousPath()) back()
        else navigate('/', { replace: true })
      }
      return ok
    })
  }

  let content
  if (page === 'notfound') {
    content = <NotFound />
  } else if (page === 'bin') {
    content = bin ? (
      <>
        {banner}
        <ErrorBoundary title="This page didn't load">
          <Suspense fallback={<MissingBin loading />}>
            <BinPage
              // A fresh page per bin, so a half-asked "Remove?" can't carry over.
              key={bin.id}
              bin={bin}
              days={route.query.get('days')}
              onCollect={() => collect(bin)}
              collectPending={pendingCollect?.id === bin.id}
              onRemove={() => removeBin(bin)}
            />
          </Suspense>
        </ErrorBoundary>
      </>
    ) : (
      // Until the first list of bins arrives, "not registered" can't be known
      // yet: say it's loading (with the offline banner if the feed is down).
      <>
        {banner}
        <MissingBin loading={!status.loaded} />
      </>
    )
  } else if (isEmpty) {
    content = <EmptyFleet connection={status.connection} onAdd={() => setShowAdd(true)} onSimulate={openSimulate} />
  } else if (page === 'map') {
    content = (
      // The map's code downloads on first use; if that fails, say so here
      // rather than taking the whole dashboard down with it.
      <ErrorBoundary title="The map didn't load">
        <Suspense fallback={<div role="status">Loading map…</div>}>
          <MapView
            bins={bins}
            selectedId={route.query.get('bin')}
            onOpen={(id) => navigate(binPath(id))}
            banner={banner}
          />
        </Suspense>
      </ErrorBoundary>
    )
  } else {
    content = (
      <>
        {banner}
        {page === 'dashboard' && <Dashboard bins={bins} query={route.query} />}
        {page === 'alerts' && (
          <AlertsPanel
            bins={pendingCollect ? bins.filter((b) => b.id !== pendingCollect.id) : bins}
            onCollect={collectById}
          />
        )}
        {page === 'route' && <RoutePanel bins={bins} query={route.query} />}
      </>
    )
  }

  return (
    <div className="app">
      <Sidebar
        page={page}
        alertCount={alertCount}
        connection={status.connection}
        transport={status.transport}
        user={status.user}
        onLogout={logout}
      />
      <div className="main">
        <Topbar
          title={title}
          subtitle={subtitle}
          headingRef={headingRef}
          bins={bins}
          onAdd={() => setShowAdd(true)}
          onSimulate={openSimulate}
        />
        <main
          ref={contentRef}
          className={page === 'map' && !isEmpty ? 'content content--map' : 'content'}
          aria-labelledby="page-title"
        >
          {content}
        </main>
      </div>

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
            dataSource.addBin(fields).then((added) => {
              setShowAdd(false)
              // The new bin's own page: its sensor ID and an empty chart that
              // fills in once the device reports.
              navigate(binPath(added.id))
            })
          }
        />
      )}
    </div>
  )
}
