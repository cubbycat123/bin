import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

// Coordinate note: .gauge-fill grows as a height% from the BOTTOM.
// .gauge-threshold is positioned as `top: 35%` from the TOP (a plain CSS
// line, easiest to place that way). "65% full" is therefore top:35% — the
// two systems are inverses of each other, hence the arithmetic in
// animateGauge() below.
//
// Declared before gsap.matchMedia() below, not after — its callbacks for an
// already-matching query run synchronously, immediately, so anything they
// reference has to exist before that call, not just before end-of-file.
const THRESHOLD_PCT = 65
const END_PCT = 78
const START_PCT = 4

// gsap.matchMedia() is how the reference doc (animation-reference/gsap-motion-reference.md)
// recommends gating everything behind prefers-reduced-motion: animations
// are only ever created inside this callback, so a reduced-motion visitor
// never has them registered in the first place rather than having them
// registered-then-skipped.
const mm = gsap.matchMedia()

mm.add('(prefers-reduced-motion: no-preference)', () => {
  heroEntrance()
  scrollReveals()
  return () => {} // no per-media cleanup needed — nothing here outlives the page
})

// Reduced-motion visitors still get the real end state of the hero visual
// (not the empty starting frame) and all content visible — just no motion.
mm.add('(prefers-reduced-motion: reduce)', () => {
  document.querySelectorAll('[data-hero], [data-reveal], [data-reveal-item]').forEach((el) => {
    el.classList.remove('reveal-hidden')
  })
  setGaugeState(THRESHOLD_PCT + 13, true)
})

/* ============================== Hero ============================== */

function heroEntrance() {
  const heroEls = gsap.utils.toArray('[data-hero]')
  gsap.set(heroEls, { opacity: 0, y: 26 })

  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } })
  tl.to(heroEls, { opacity: 1, y: 0, duration: 0.6, stagger: 0.09 })
  tl.add(animateGauge(), '-=0.35')
}

/* ============================ Gauge visual ============================ */
//
// Illustrates the mechanism (a reading rising, a threshold that would
// trigger a pickup), not a claim about real deployed sensors — see the
// caption under the gauge and the HTML comment above the pilot form for the
// no-fabrication reasoning. THRESHOLD_PCT/END_PCT/START_PCT are declared up
// top, next to the matchMedia calls that need them before this point runs.

function setGaugeState(pct, immediate) {
  const fill = document.getElementById('gaugeFill')
  const value = document.getElementById('gaugeValue')
  if (!fill || !value) return
  const color = pct >= THRESHOLD_PCT ? getVar('--signal') : getVar('--steel')
  if (immediate) {
    gsap.set(fill, { height: `${pct}%`, backgroundColor: color })
  }
  value.textContent = `${String(Math.round(pct)).padStart(2, '0')}%`
}

function getVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function animateGauge() {
  const fill = document.getElementById('gaugeFill')
  const value = document.getElementById('gaugeValue')
  const tl = gsap.timeline()
  if (!fill || !value) return tl

  const proxy = { pct: START_PCT }
  const paint = () => {
    value.textContent = `${String(Math.round(proxy.pct)).padStart(2, '0')}%`
    fill.style.height = `${proxy.pct}%`
  }

  // Phase 1: rises to the threshold. Neutral colour — this is normal,
  // expected operation, nothing needs attention yet.
  tl.to(proxy, {
    pct: THRESHOLD_PCT,
    duration: 1.1,
    ease: 'power2.inOut',
    onUpdate: paint,
  })
  // Explicit label rather than '<'/relative offsets — '<' anchors to the
  // *start* of the previously-added tween, not its end, which briefly had
  // phase 1 and phase 3 both fighting over proxy.pct at the same time.
  // A label makes "right when phase 1 ends" unambiguous.
  tl.addLabel('threshold')
  // Phase 2: crosses the threshold. The colour shift lands exactly on the
  // moment the reading becomes actionable — that's the point of the visual.
  tl.to(fill, { backgroundColor: getVar('--signal'), duration: 0.5, ease: 'power1.inOut' }, 'threshold')
  tl.to(proxy, { pct: END_PCT, duration: 0.6, ease: 'power2.out', onUpdate: paint }, 'threshold+=0.1')

  return tl
}

/* ============================ Scroll reveals ============================ */
//
// [data-reveal] sections and [data-reveal-item] cards inside a
// [data-reveal-group] fade/slide in once, on the way down the page. Classed
// (not GSAP-tweened) on purpose: .reveal-hidden + the CSS transition in
// style.css means the DOM's default state is fully visible, and this only
// ever *hides then reveals* after confirming both JS and motion are active.

function scrollReveals() {
  document.querySelectorAll('[data-reveal]').forEach((section) => {
    section.classList.add('reveal-hidden')
    ScrollTrigger.create({
      trigger: section,
      start: 'top 85%',
      once: true,
      onEnter: () => section.classList.remove('reveal-hidden'),
    })
  })

  document.querySelectorAll('[data-reveal-group]').forEach((group) => {
    const items = Array.from(group.querySelectorAll('[data-reveal-item]'))
    items.forEach((item, i) => {
      item.classList.add('reveal-hidden')
      item.style.transitionDelay = `${i * 70}ms`
    })
    ScrollTrigger.create({
      trigger: group,
      start: 'top 88%',
      once: true,
      onEnter: () => items.forEach((item) => item.classList.remove('reveal-hidden')),
    })
  })
}

/* ============================== Pilot form ============================== */
//
// No backend on this static site. Assembles a mailto: link from the real
// field values and hands off to the visitor's mail client — genuine
// behavior, not a fabricated "request sent!" success state with nothing
// behind it. See the HTML comment above the form for the placeholder
// address this needs before the site goes live.

const PILOT_INBOX = 'pilot@binsense.example'

document.getElementById('pilotForm')?.addEventListener('submit', (e) => {
  e.preventDefault()
  const form = e.currentTarget
  const data = Object.fromEntries(new FormData(form).entries())

  const subject = `Pilot request — ${data.org || 'new site'}`
  const body = [
    `Name: ${data.name}`,
    `Organization: ${data.org}`,
    `Email: ${data.email}`,
    `Site type: ${data.siteType}`,
    data.message ? `\n${data.message}` : '',
  ].join('\n')

  window.location.href =
    `mailto:${PILOT_INBOX}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
})
