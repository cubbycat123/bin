import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App'
import Worklist from './components/Worklist'
import Login from './components/Login'
import { dataSource } from './dataSource'

// Tiny client-side router: '/worklist' (or '#/worklist') is the crew view,
// everything else is the dashboard. pushState navigation keeps the page —
// and therefore the one open WebSocket and its bin cache — alive across view
// switches, so both views always show the same bins without reconnecting.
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

  if (status.connection === 'unauthorized') return <Login />

  return route === 'worklist' ? (
    <Worklist onBack={() => navigate('/')} />
  ) : (
    <App onOpenWorklist={() => navigate('/worklist')} />
  )
}

createRoot(document.getElementById('root')).render(<Root />)
