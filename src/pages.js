// What each page is called: in the top bar, the browser tab, and on the links
// that lead back to it. Paths and matching live in src/router.jsx.

import { matchRoute } from './router'

export const PAGES = {
  dashboard: { label: 'Dashboard', title: 'Network overview', subtitle: 'Every monitored bin at a glance' },
  map: { label: 'Map', title: 'Live map', subtitle: 'Fill levels across the network' },
  alerts: { label: 'Alerts', title: 'Alerts', subtitle: 'What needs attention right now' },
  route: { label: 'Route', title: "Today's route", subtitle: 'Suggested pickups, worst first' },
  worklist: { label: 'Worklist', title: 'Bin worklist' },
  bin: { label: 'Bin', title: 'Bin' },
  notfound: { label: 'Dashboard', title: 'Page not found', subtitle: '' },
}

/** Short name of the page at an app path, for "Back to …" links. */
export function pageLabel(path) {
  const { page } = matchRoute(path)
  return page === 'notfound' ? 'Dashboard' : PAGES[page].label
}

/** The address of one bin's page. */
export const binPath = (id) => `/bins/${encodeURIComponent(id)}`
