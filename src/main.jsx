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
import { useRoute } from './router'

// The website's demo build says it's a demo, in a bar along the top.
const DemoBar = IS_DEMO ? lazy(() => import('./demo/DemoBar')) : null

function Root() {
  // Each screen has its own address (see src/router.jsx). Changing page keeps
  // this document, and with it the one open WebSocket and its bin cache, so
  // every page shows the same bins without reconnecting.
  const route = useRoute()
  // Gates every page behind the sign-in (see src/components/Login.jsx and
  // server/session.js) rather than each page checking this itself: one auth
  // boundary above the pages, not one copy per page.
  const [status, setStatus] = useState(() => dataSource.getStatus())

  useEffect(() => dataSource.subscribeStatus(setStatus), [])

  const view =
    status.connection === 'unauthorized' ? (
      <Login />
    ) : !status.role ? (
      // Nothing is shown until the server says which role this session has, so
      // a crew phone never flashes the supervisor dashboard. (The server
      // enforces the roles regardless; this only decides which screens to offer.)
      <Waiting offline={status.connection === 'offline'} />
    ) : status.role === 'crew' ? (
      // Crew logins get the worklist and nothing else, at any address: no way
      // into a dashboard whose buttons the server would refuse anyway.
      <Worklist user={status.user} />
    ) : route.page === 'worklist' ? (
      <Worklist user={status.user} canGoBack />
    ) : (
      <App route={route} />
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
