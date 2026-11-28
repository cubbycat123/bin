// Client-side pages: every screen has its own address, so a click goes to a
// new page the browser knows about. Back and Forward work, a reload stays on
// the same screen, and a link can be opened in a new tab or sent to someone.
//
//   /                  dashboard          /bins/:id   one bin
//   /map[?bin=:id]     live map           /worklist   crew worklist
//   /alerts            alerts             anything else: "page not found"
//   /route             today's route
//
// Navigation is pushState, not a page load, so the one open WebSocket and its
// bin cache (src/sensorApi.js) survive every page change.
//
// The website's demo is static files under /demo/, where only the part after
// "#" survives a reload, so the demo keeps the same paths in the hash instead:
// /demo/#/map, /demo/#/bins/bin-3.

import { useMemo, useSyncExternalStore } from 'react'
import { IS_DEMO } from './demo/isDemo'

const BASE = import.meta.env.BASE_URL
const HASH_MODE = IS_DEMO

const listeners = new Set()
// How the latest change happened: a link (scroll the new page to the top) or
// Back/Forward (put the old page back where it was).
let lastChange = { pop: false }
let readScroll = null

function emit(pop) {
  lastChange = { pop }
  for (const fn of listeners) fn()
}

window.addEventListener('popstate', () => emit(true))
// Someone editing the "#/..." part of the address by hand in the demo.
if (HASH_MODE) window.addEventListener('hashchange', () => emit(true))

// Old bookmarks of the crew view were "/#/worklist" on the real app too.
if (!HASH_MODE && window.location.pathname === BASE && window.location.hash.startsWith('#/')) {
  window.history.replaceState(window.history.state, '', window.location.hash.slice(1))
}

/** The address of a page, as an href. `to` is an app path like "/map?bin=bin-3". */
export function href(to) {
  return HASH_MODE ? `${BASE}${window.location.search}#${to}` : to
}

/** The app path of the page on screen, e.g. "/bins/bin-3?days=30". */
export function currentPath() {
  if (HASH_MODE) {
    const hash = window.location.hash.slice(1)
    return hash.startsWith('/') ? hash : '/'
  }
  return window.location.pathname + window.location.search
}

/**
 * Go to a page. `replace` swaps the current history entry instead of adding
 * one: for a filter or a tab on the same page, where Back should leave the
 * page rather than step through every filter that was tried.
 */
export function navigate(to, { replace = false } = {}) {
  if (to === currentPath()) return
  const state = window.history.state ?? {}
  if (replace) {
    window.history.replaceState(state, '', href(to))
  } else {
    // Remember where this page was scrolled, for when Back returns to it.
    if (readScroll) window.history.replaceState({ ...state, scroll: readScroll() }, '', window.location.href)
    window.history.pushState({ depth: (state.depth ?? 0) + 1, from: currentPath() }, '', href(to))
  }
  emit(false)
}

/** Lets the page's scrolling area report its position (see navigate). */
export function trackScroll(read) {
  readScroll = read
  return () => {
    if (readScroll === read) readScroll = null
  }
}

/** Scroll position to restore after Back/Forward, or 0 for a new page. */
export function scrollForThisPage() {
  return lastChange.pop ? (window.history.state?.scroll ?? 0) : 0
}

/** The app path that led here, if it was a page of this app; else null. */
export function previousPath() {
  const state = window.history.state
  return state?.depth > 0 && typeof state.from === 'string' ? state.from : null
}

export function back() {
  window.history.back()
}

/**
 * Which page an app path names: { page, params, query }. `page` is one of
 * dashboard, map, alerts, route, worklist, bin, notfound.
 */
export function matchRoute(path) {
  const url = new URL(path, 'http://app.invalid')
  const parts = url.pathname.split('/').filter(Boolean)
  const query = url.searchParams
  if (parts.length === 0) return { page: 'dashboard', params: {}, query }
  if (parts.length === 1 && ['map', 'alerts', 'route', 'worklist'].includes(parts[0])) {
    return { page: parts[0], params: {}, query }
  }
  if (parts.length === 2 && parts[0] === 'bins') {
    let id
    try {
      id = decodeURIComponent(parts[1])
    } catch {
      return { page: 'notfound', params: {}, query }
    }
    return { page: 'bin', params: { id }, query }
  }
  return { page: 'notfound', params: {}, query }
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The page on screen; re-renders whenever it changes. */
export function useRoute() {
  const path = useSyncExternalStore(subscribe, currentPath)
  return useMemo(() => ({ path, ...matchRoute(path) }), [path])
}

/** A left click with no modifier keys: the browser would open the link here. */
const isPlainClick = (event) =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  !event.currentTarget.target

/**
 * An app link: a real <a href>, so it can be opened in a new tab, copied, or
 * middle-clicked like any link. A plain click changes page without a reload.
 */
export function Link({ to, replace = false, onClick, ...props }) {
  return (
    <a
      {...props}
      href={href(to)}
      onClick={(event) => {
        onClick?.(event)
        if (!isPlainClick(event)) return
        event.preventDefault()
        navigate(to, { replace })
      }}
    />
  )
}

/**
 * A link back to the page that led here, using the browser's own Back so the
 * history doesn't fill up with loops (and the page comes back scrolled where it
 * was). Opened straight from an address, it goes to `fallback` instead.
 * `children` is a function of the path it leads to, for its label.
 */
export function BackLink({ fallback = '/', children, ...props }) {
  const previous = previousPath()
  return (
    <Link
      {...props}
      to={previous ?? fallback}
      onClick={(event) => {
        if (previous && isPlainClick(event)) {
          event.preventDefault()
          back()
        }
      }}
    >
      {children(previous ?? fallback)}
    </Link>
  )
}

/** "/map?bin=x" style query strings, leaving out empty values. */
export function withQuery(pathname, params) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `${pathname}?${text}` : pathname
}
