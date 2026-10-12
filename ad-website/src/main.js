import './fonts.js'
import './style.css'
import { BOARD_ROWS, matrixHtml, needsEmptying, order, rowHtml, rowsHtml } from './board.js'

/* ---------------------------------------------------- explanations -------
   Figures that move when seen ([data-play]): `played` once, `playing` while
   on screen. */
const player = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      entry.target.classList.toggle('playing', entry.isIntersecting)
      if (entry.isIntersecting) entry.target.classList.add('played')
    }
  },
  { threshold: 0.3 },
)
document.querySelectorAll('[data-play]').forEach((el) => player.observe(el))

/* ------------------------------------------------------- hero tag -------
   The reading drawn on the hero photo points at the bin in it. The photo is
   cropped to fill its card (object-fit: cover), differently at every window
   size, so the point is worked out from the crop rather than fixed. */
const heroCard = document.querySelector('.hero-card')
const heroPhoto = heroCard?.querySelector('.hero-photo')
const heroTag = heroCard?.querySelector('.hero-tag')
// The bin, as a fraction of the (mirrored) photo, and the photo's
// object-position (see .hero-photo in style.css).
const BIN_AT = { x: 0.19, y: 0.79 }
const PHOTO_POSITION = { x: 0.5, y: 0.62 }

function placeHeroTag() {
  const width = heroCard.clientWidth
  const height = heroCard.clientHeight
  const iw = heroPhoto.naturalWidth || 1600
  const ih = heroPhoto.naturalHeight || 1067
  const scale = Math.max(width / iw, height / ih)
  const shownW = iw * scale
  const shownH = ih * scale
  heroTag.style.left = `${(width - shownW) * PHOTO_POSITION.x + BIN_AT.x * shownW}px`
  heroTag.style.top = `${(height - shownH) * PHOTO_POSITION.y + BIN_AT.y * shownH}px`
  // In a short window the bin can end up behind the buttons or the board:
  // then there's nothing to point at, and the tag stays out of the way.
  const tag = heroTag.getBoundingClientRect()
  const clash = ['.hero-copy', '.board'].some((selector) => {
    const box = heroCard.querySelector(selector).getBoundingClientRect()
    return tag.left < box.right + 12 && tag.right > box.left - 12 && tag.top < box.bottom + 12 && tag.bottom > box.top - 12
  })
  heroTag.style.visibility = clash ? 'hidden' : ''
}

if (heroTag && heroPhoto) {
  new ResizeObserver(placeHeroTag).observe(heroCard)
  heroPhoto.addEventListener('load', placeHeroTag)
}

/* ----------------------------------------------------------- board -------
   The hero's board joins the demo's simulation: the same shared worker the
   demo frames further down use (/demo/assets/worker.js, see the root
   vite.config.js), so a bin emptied on the demo phone drops here too. The
   build already filled the board in, so without a shared worker (or
   JavaScript) it just stays as it was built. */
const board = document.querySelector('[data-board]')
const matrix = document.querySelector('[data-matrix]')

function joinSimulation() {
  if (!board || typeof SharedWorker === 'undefined') return
  let worker
  try {
    worker = new SharedWorker('/demo/assets/worker.js', { type: 'module', name: 'binsight-demo' })
  } catch {
    return
  }
  const rows = board.querySelector('[data-board-rows]')
  const state = board.querySelector('[data-board-state]')
  const fills = new Map() // id -> the % the board shows
  const fleet = new Map() // id -> bin, the whole fleet, for the dot grid

  // Readings arrive a few at a time; draw the grid once per frame.
  let drawing = false
  const drawMatrix = () => {
    if (!matrix || drawing) return
    drawing = true
    requestAnimationFrame(() => {
      drawing = false
      const bins = [...fleet.values()]
      matrix.querySelector('[data-matrix-grid]').innerHTML = matrixHtml(bins)
      matrix.querySelector('[data-matrix-count]').textContent = bins.filter(needsEmptying).length
      matrix.querySelector('[data-matrix-total]').textContent = bins.length
    })
  }

  worker.port.onmessage = ({ data }) => {
    if (data?.type === 'bins') {
      fleet.clear()
      for (const b of data.bins) fleet.set(b.id, b)
    } else if (data?.type === 'bin') {
      fleet.set(data.bin.id, data.bin)
    } else if (data?.type === 'bin-removed') {
      fleet.delete(data.id)
    }
    drawMatrix()

    if (data?.type === 'bins') {
      // A fresh fleet (first contact, or the demo's Reset): sort it once.
      // After that each bin keeps its row, so nothing jumps while it's read.
      const top = order(data.bins).slice(0, BOARD_ROWS)
      fills.clear()
      for (const b of top) fills.set(b.id, Math.round(b.fillPercentage))
      rows.innerHTML = rowsHtml(top, Date.now())
      state.textContent = 'Live · simulated'
    } else if (data?.type === 'bin' && fills.has(data.bin.id)) {
      const row = rows.querySelector(`[data-id="${CSS.escape(data.bin.id)}"]`)
      if (!row) return
      const position = Number(row.querySelector('.b-n').textContent)
      row.outerHTML = rowHtml(data.bin, position, Date.now())
      // A reading that moved the number gets a brief mark, like a board flipping.
      const fill = Math.round(data.bin.fillPercentage)
      if (fills.get(data.bin.id) !== fill) {
        rows.querySelector(`[data-id="${CSS.escape(data.bin.id)}"] .b-pct`)?.classList.add('tick')
      }
      fills.set(data.bin.id, fill)
    } else if (data?.type === 'bin-removed' && fills.has(data.id)) {
      rows.querySelector(`[data-id="${CSS.escape(data.id)}"]`)?.remove()
      fills.delete(data.id)
    }
  }
  worker.port.start()
  addEventListener('pagehide', () => worker.port.postMessage({ op: 'bye' }))
}

joinSimulation()

/* ---------------------------------------------------------- demo --------
   The live demo is the real app, so it's only loaded as the section comes
   near, and only into frames that are actually showing (the dashboard frame
   is hidden on phones). Until it's ready, its screenshot stands in. */
const frames = [...document.querySelectorAll('.frame[data-src]')]

function load(frame) {
  if (frame.querySelector('iframe') || frame.offsetParent === null) return
  const iframe = document.createElement('iframe')
  iframe.title = frame.dataset.title
  iframe.src = frame.dataset.src
  iframe.addEventListener('load', () => frame.classList.add('is-loaded'), { once: true })
  frame.append(iframe)
}

const demoWatcher = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) if (entry.isIntersecting) load(entry.target)
  },
  { rootMargin: '600px 0px' },
)
frames.forEach((frame) => demoWatcher.observe(frame))
// A frame hidden at load (phone width) can appear later (rotated, resized).
window.addEventListener('resize', () => {
  for (const frame of frames) {
    const box = frame.getBoundingClientRect()
    if (box.width > 0 && box.top < window.innerHeight + 600 && box.bottom > -600) load(frame)
  }
})

/* ------------------------------------------------------- pricing --------
   Plain arithmetic on the two published prices. */
const range = document.getElementById('calc-bins')
if (range) {
  const money = (n) => `$${n.toLocaleString('en-CA')}`
  const count = document.getElementById('calc-count')
  const once = document.getElementById('calc-once')
  const month = document.getElementById('calc-month')
  const year = document.getElementById('calc-year')
  const quantities = document.querySelectorAll('[data-calc-qty]')
  const update = () => {
    const bins = Number(range.value)
    count.value = bins
    for (const q of quantities) q.textContent = bins
    once.textContent = money(bins * 100)
    month.textContent = money(bins * 10)
    year.textContent = money(bins * 100 + 12 * bins * 10)
  }
  range.addEventListener('input', update)
  update()
}

/* --------------------------------------------------------- pilot --------
   No backend: the form writes the email and opens the visitor's email app.
   Nothing pretends it was sent. */
const form = document.getElementById('pilot-form')
const status = document.getElementById('form-status')
const INBOX = __SITE_EMAIL__

form?.addEventListener('submit', (event) => {
  event.preventDefault()
  // Spaces alone don't count as filling a field in.
  for (const field of form.querySelectorAll('input, textarea')) field.value = field.value.trim()
  form.classList.add('was-validated')
  if (!form.checkValidity()) {
    const first = form.querySelector(':invalid')
    first?.focus()
    status.classList.remove('is-done')
    status.textContent = 'Please fill in your name, organization, email and type of site.'
    return
  }
  const data = Object.fromEntries(new FormData(form))
  const subject = `Pilot request: ${data.organization}`
  const body = [
    `Name: ${data.name}`,
    `Organization: ${data.organization}`,
    `Email: ${data.email}`,
    `Type of site: ${data.site}`,
    data.message ? `\n${data.message}` : '',
  ].join('\n')
  window.location.href = `mailto:${INBOX}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  status.classList.add('is-done')
  status.textContent = `Your email app should open with the message ready to send. If it doesn't, write to ${INBOX}.`
})
