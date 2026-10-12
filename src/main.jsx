import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App'
import Worklist from './components/Worklist'
import Login from './components/Login'
import ErrorBoundary from './components/ErrorBoundary'
import { Logo } from './icons'
import { dataSource } from './dataSource'
import { IS_DEMO } from './demo/isDemo'

// The website's demo build says it's a demo, in a bar along the top.
const DemoBar = IS_DEMO ? lazy(() => import('./demo/DemoBar')) : null

// Tiny client-side router: '/worklist' (or '#/worklist') is the crew view,
// everything else is the dashboard. pushState navigation keeps the page —
// and therefore the one open WebSocket and its bin cache — alive across view
// switches, so both views always show the same bins without reconnecting.
// The demo is static files under /demo/, where only the hash form survives a
// reload.
const HOME = import.meta.env.BASE_URL
const WORKLIST = IS_DEMO ? `${HOME}#/worklist` : '/worklist'

function getRoute() {
  const path = window.location.pathname.replace(/\/+$/, '')
  if (path.endsWith('/worklist') || window.location.hash === '#/worklist') return 'worklist'
  return 'dashboard'
}

function Root() {
  const [route, setRoute] = useState(getRoute)
  // Gates both views behind the dashboard login (see src/components/Login.jsx
  // and server/session.js) rather than each of App/Worklist checking this
  // itself — one auth boundary above the router, not two copies of it.
  const [status, setStatus] = useState(() => dataSource.getStatus())

  useEffect(() => {
    const onNav = () => setRoute(getRoute())
    window.addEventListener('popstate', onNav)
    window.addEventListener('hashchange', onNav)
    return () => {
      window.removeEventListener('popstate', onNav)
      window.removeEventListener('hashchange', onNav)
    }
  }, [])

  useEffect(() => dataSource.subscribeStatus(setStatus), [])

  const navigate = (path) => {
    window.history.pushState({}, '', path)
    setRoute(getRoute())
  }

  const view =
    status.connection === 'unauthorized' ? (
      <Login />
    ) : !status.role ? (
      // Nothing is shown until the server says which role this session has, so
      // a crew phone never flashes the supervisor dashboard. (The server
      // enforces the roles regardless; this only decides which screens to offer.)
      <Waiting offline={status.connection === 'offline'} />
    ) : status.role === 'crew' ? (
      // Crew logins get the worklist and nothing else: no way back to a
      // dashboard whose buttons the server would refuse anyway.
      <Worklist />
    ) : route === 'worklist' ? (
      <Worklist onBack={() => navigate(HOME)} />
    ) : (
      <App onOpenWorklist={() => navigate(WORKLIST)} />
    )
  // A screen that fails to render shows a way out instead of a blank page.
  const screen = <ErrorBoundary fullPage>{view}</ErrorBoundary>

  if (!DemoBar) return screen
  return (
    <>
      <Suspense fallback={null}>
        <DemoBar />
      </Suspense>
      {screen}
    </>
  )
}

function Waiting({ offline }) {
  return (
    <div className="login-screen">
      <div className="fleet-empty login-card" role="status">
        <span className="fleet-empty-badge">
          <Logo width={30} height={30} />
        </span>
        <p className="fleet-empty-lead">
          {offline ? "Can't reach the server. Retrying automatically…" : 'Connecting…'}
        </p>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Root />)
