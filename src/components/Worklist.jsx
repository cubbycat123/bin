import { useCallback, useEffect, useRef, useState } from 'react'
// Same data layer as the dashboard (see src/dataSource.js) so both views
// always agree on bin state.
import { dataSource } from '../dataSource'
import { COLLECTION_THRESHOLD } from '../config'
import { needsCollection } from '../status'
import { IconCheck, IconChevronLeft, IconWifiOff, Logo } from '../icons'
import { FeedBanner } from './bits'
import { IS_DEMO } from '../demo/isDemo'
import { BackLink } from '../router'
import { pageLabel } from '../pages'
import { useDocumentTitle } from '../hooks'

const UNDO_MS = 5000
const MAX_NAMED_OFFLINE = 5

/** The shrinking bar under the undo toast. When an earlier tap is still ticking
 * and becomes the toast again (after its successor is undone), the bar starts
 * partway through so it shows the time that bin really has left. The offset is
 * read once on mount: changing animation-delay on a running animation would
 * make the bar jump on every re-render. */
function UndoBar({ since }) {
  const [elapsed] = useState(() => Math.min(UNDO_MS, Date.now() - since))
  return <span className="work-toast-bar" style={{ animationDelay: `-${elapsed}ms` }} />
}

/**
 * Mobile worklist for custodial staff: every bin over the "needs attention"
 * threshold, worst first, with a big one-tap "Mark emptied" button.
 *
 * Marking is optimistic: the row disappears immediately and an Undo toast
 * shows for a few seconds; the collection is only sent to the server when the
 * undo window expires. Undo just cancels the pending send.
 *
 * Two things keep a tap from being lost:
 *  - Leaving the page (tab hidden, closed, or navigating back) sends anything
 *    still waiting out its undo window right away. A phone that locks mid-window
 *    would otherwise drop the tap.
 *  - If the send fails, the row comes back and a banner says why, with a retry.
 *    The bin is never left looking handled when the server doesn't know.
 *
 * `canGoBack`: a supervisor looking at the crew's view gets a link back to the
 * dashboard. `user`: who is signed in (Google sign-in), shown on shared phones.
 */
export default function Worklist({ canGoBack = false, user = null }) {
  useDocumentTitle('Bin worklist')
  const [bins, setBins] = useState(() => dataSource.getBins())
  const [status, setStatus] = useState(() => dataSource.getStatus())
  useEffect(() => dataSource.subscribe(setBins), [])
  useEffect(() => dataSource.subscribeStatus(setStatus), [])

  // A tapped bin is 'undo' (waiting out UNDO_MS) or 'saving' (request in
  // flight). Its row stays hidden in both, so it can't flash back at its old
  // fill level between the request finishing and the live update arriving.
  const [pendings, setPendings] = useState([]) // { id, name, phase, at }
  const [failures, setFailures] = useState([]) // { id, name, message }
  const [signingOut, setSigningOut] = useState(false)
  const timers = useRef(new Map()) // id -> { timer, name }, undo windows still open
  const inFlight = useRef(new Set()) // save promises not yet settled

  /** Send one tap now. Resolves to whether the server accepted it. */
  const save = useCallback((id, name) => {
    const waiting = timers.current.get(id)
    if (waiting) {
      clearTimeout(waiting.timer)
      timers.current.delete(id)
    }
    setPendings((p) =>
      p.some((x) => x.id === id)
        ? p.map((x) => (x.id === id ? { ...x, phase: 'saving' } : x))
        : [...p, { id, name, phase: 'saving', at: Date.now() }],
    )
    const done = dataSource.markCollected(id).then(
      () => {
        setPendings((p) => p.filter((x) => x.id !== id))
        return true
      },
      (err) => {
        setPendings((p) => p.filter((x) => x.id !== id))
        setFailures((f) => [...f.filter((x) => x.id !== id), { id, name, message: err.message }])
        return false
      },
    )
    inFlight.current.add(done)
    done.finally(() => inFlight.current.delete(done))
    return done
  }, [])

  /** Send every tap still waiting out its undo window. */
  const flush = useCallback(() => {
    for (const [id, { name }] of [...timers.current]) save(id, name)
  }, [save])

  // Logging out ends the session on the server, after which a save can't go
  // through — so send anything pending first, and stay logged in if a save
  // fails, so the banner (and its retry) is still there to see.
  const signOut = async () => {
    setSigningOut(true)
    flush()
    const results = await Promise.all([...inFlight.current])
    if (results.every(Boolean)) dataSource.logout()
    else setSigningOut(false)
  }

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
      flush() // leaving the worklist ends the undo window too
    }
  }, [flush])

  const mark = (bin) => {
    timers.current.set(bin.id, { name: bin.name, timer: setTimeout(() => save(bin.id, bin.name), UNDO_MS) })
    setFailures((f) => f.filter((x) => x.id !== bin.id))
    setPendings((p) => [...p, { id: bin.id, name: bin.name, phase: 'undo', at: Date.now() }])
  }

  const undo = () => {
    const last = [...pendings].reverse().find((p) => p.phase === 'undo')
    if (!last) return
    clearTimeout(timers.current.get(last.id)?.timer)
    timers.current.delete(last.id)
    setPendings((p) => p.filter((x) => x.id !== last.id))
  }

  const retry = (failure) => {
    setFailures((f) => f.filter((x) => x.id !== failure.id))
    save(failure.id, failure.name)
  }
  const dismiss = (id) => setFailures((f) => f.filter((x) => x.id !== id))

  const pendingIds = new Set(pendings.map((p) => p.id))
  const rows = bins
    .filter((b) => needsCollection(b) && !pendingIds.has(b.id))
    .sort((a, b) => b.fillPercentage - a.fillPercentage)
  const latest = [...pendings].reverse().find((p) => p.phase === 'undo')

  // Offline bins are left off the list on purpose (their last reading may be
  // days old). Say so, or a crew reads "All clear" next to a bin nobody can see.
  const offline = bins.filter((b) => b.status === 'offline')
  const offlineNames =
    offline
      .slice(0, MAX_NAMED_OFFLINE)
      .map((b) => b.name)
      .join(', ') + (offline.length > MAX_NAMED_OFFLINE ? ` and ${offline.length - MAX_NAMED_OFFLINE} more` : '')

  // "No bins over the threshold" and "no bins at all" both produce an empty
  // list, but only the first one means the crew is actually done. Telling a
  // custodian "all clear" when the fleet is empty or the feed is down would be
  // a lie they'd act on.
  const noFleet = bins.length === 0 && (status.loaded || status.connection === 'offline')
  const disconnected = status.connection === 'offline'

  return (
    <div className="worklist">
      <header className="worklist-head">
        <div className="worklist-bar">
          {/* No way back for a crew login: the dashboard is supervisor-only. */}
          {canGoBack ? (
            <BackLink className="worklist-back" fallback="/">
              {(to) => (
                <>
                  <IconChevronLeft width={15} height={15} /> {pageLabel(to)}
                </>
              )}
            </BackLink>
          ) : (
            <span className="worklist-user">{user ? user.name || user.email : ''}</span>
          )}
          {/* Crew phones get shared and lost; logging out has to be one tap
              away, not behind a dashboard the crew can't open. */}
          <button className="worklist-back worklist-logout" onClick={signOut} disabled={signingOut}>
            {signingOut ? 'Saving…' : IS_DEMO ? 'Exit demo' : 'Log out'}
          </button>
        </div>
        <h1>Bin worklist</h1>
        <span className="worklist-count">
          {noFleet
            ? disconnected
              ? 'No connection'
              : 'No bins yet'
            : rows.length === 0
              ? offline.length > 0
                ? 'None to empty'
                : 'All clear'
              : `${rows.length} bin${rows.length === 1 ? '' : 's'} to empty`}
        </span>
      </header>

      {disconnected && !noFleet && <FeedBanner since={status.offlineSince} />}

      {failures.map((f) => (
        <div className="work-error" role="alert" key={f.id}>
          <span className="work-error-text">
            <b>{f.name}</b> was not marked emptied. {f.message}
          </span>
          <button className="work-error-btn" onClick={() => retry(f)}>
            Try again
          </button>
          <button className="work-error-btn work-error-btn--quiet" onClick={() => dismiss(f.id)}>
            Dismiss
          </button>
        </div>
      ))}

      {noFleet ? (
        <div className="work-empty">
          <span className={`work-empty-badge${disconnected ? ' work-empty-badge--off' : ''}`}>
            {disconnected ? <IconWifiOff width={30} height={30} /> : <Logo width={32} height={32} />}
          </span>
          <p className="work-empty-title">
            {disconnected ? "Can't reach the server" : 'No bins are being monitored yet'}
          </p>
          <p className="work-empty-sub">
            {disconnected
              ? 'This list needs a live connection to the Binlet server. Retrying automatically.'
              : 'No sensors have been provisioned. Once a supervisor registers bins and their sensors start reporting, the ones that need emptying show up here.'}
          </p>
        </div>
      ) : rows.length === 0 ? (
        <div className="work-empty">
          <span className="work-empty-badge">
            <IconCheck width={30} height={30} />
          </span>
          <p className="work-empty-title">
            {offline.length > 0 ? 'No reporting bin needs emptying' : 'Nothing needs attention right now'}
          </p>
          <p className="work-empty-sub">Bins appear here automatically once they reach {COLLECTION_THRESHOLD}% full.</p>
        </div>
      ) : (
        <ul className="work-list">
          {rows.map((bin) => (
            <li key={bin.id} className="work-row">
              <span className={`work-dot bg--${bin.status}`} />
              <div className="work-info">
                <div className="work-name">
                  {bin.name}
                  {/* A demo bin isn't a real place: never let a crew drive to one unawares. */}
                  {bin.simulated && <span className="demo-label"> · Demo</span>}
                </div>
                <div className="work-address">{bin.address}</div>
              </div>
              <div className="work-fill">{Math.round(bin.fillPercentage)}%</div>
              <button className="work-btn" onClick={() => mark(bin)}>
                Mark emptied
              </button>
            </li>
          ))}
        </ul>
      )}

      {!noFleet && offline.length > 0 && (
        <div className="work-note">
          <IconWifiOff width={18} height={18} />
          <p>
            <b>
              {offline.length} bin{offline.length === 1 ? '' : 's'} not listed — sensor offline.
            </b>{' '}
            The last reading may be out of date, so {offline.length === 1 ? 'this one is' : 'these are'} not ranked
            here: {offlineNames}.
          </p>
        </div>
      )}

      {latest && (
        <div className="work-toast" key={latest.id}>
          <IconCheck width={18} height={18} />
          <span className="work-toast-text">
            <b>{latest.name}</b> marked emptied
          </span>
          <button className="work-undo" onClick={undo}>
            Undo
          </button>
          <UndoBar since={latest.at} />
        </div>
      )}
    </div>
  )
}
