import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { Flip } from 'gsap/Flip'
import { animate } from 'motion'

gsap.registerPlugin(ScrollTrigger, SplitText, Flip)

// Instrument coordinate system — see the comment above animateInstrument().
// Declared up top, not after gsap.matchMedia() below, because a matching
// media-query callback runs synchronously and immediately, before any code
// further down the file has executed (a real bug from the first pass:
// referencing a const declared later threw a temporal-dead-zone error in
// the production build).
const THRESHOLD_PCT = 65
const END_PCT = 78
const START_PCT = 4
const BIN_TOP_Y = 30 // 100% full
const BIN_BOTTOM_Y = 310 // 0% full
const BIN_RANGE = BIN_BOTTOM_Y - BIN_TOP_Y

const SPRING = { type: 'spring', stiffness: 380, damping: 22 }
const SPRING_SNAPPY = { type: 'spring', stiffness: 520, damping: 24 }

function pctToY(pct) {
  return BIN_BOTTOM_Y - (pct / 100) * BIN_RANGE
}

/**
 * Everything waits on this. Two independent reasons, not one:
 *
 * 1. SplitText's `type: 'lines'` measures actual rendered line breaks —
 *    splitting against a fallback font before Space Grotesk/Inter finish
 *    loading, then having the real font swap in and reflow, leaves the
 *    line-mask reveal animating the wrong boundaries.
 * 2. ScrollTrigger caches trigger positions at creation time. Web fonts
 *    loading async after that shifts every heading's height, which shifts
 *    every section below it — a real gap in the first pass of this site,
 *    not present in dev where fonts are often already cached.
 *
 * Content is fully visible by default (see style.css's [data-reveal] rules)
 * while this is pending, so there's no blank-page cost to waiting.
 */
document.fonts.ready.then(init)

function init() {
  const mm = gsap.matchMedia()

  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const splits = splitHeadlines()
    heroEntrance(splits.hero)
    sonarLoop()
    scrollReveals(splits.sections)
    compareBars()
    stepsProgress()
    countUps({ onScroll: true })
    bgParallax()
    springButtons()
    tiltCards()
    vsCardInteraction(true)
    ScrollTrigger.refresh()
    return () => {}
  })

  mm.add('(prefers-reduced-motion: reduce)', () => {
    document.querySelectorAll('[data-hero], [data-reveal], [data-reveal-item]').forEach((el) => {
      el.classList.remove('reveal-hidden')
    })
    setInstrumentState(END_PCT, true)
    countUps({ onScroll: false })
    vsCardInteraction(false)
  })
}

/* ============================== Headline splitting ============================== */
//
// Every [data-split-text] gets its lines masked (SplitText's `mask: "lines"`
// wraps each line in its own overflow-hidden span) so they can rise into
// place rather than just fading — the hero H1 and every section eyebrow/H2.
// Returns the split instances split by section so the reveal/entrance
// functions below can drive them without re-querying or re-splitting.

function splitHeadlines() {
  const heroTargets = document.querySelectorAll('.hero [data-split-text]')
  const hero = Array.from(heroTargets).map((el) => {
    const split = SplitText.create(el, { type: 'lines', mask: 'lines' })
    gsap.set(split.lines, { yPercent: 110 })
    return split
  })

  const sections = new Map()
  document.querySelectorAll('.section [data-split-text]').forEach((el) => {
    const section = el.closest('[data-reveal]')
    if (!section) return
    const split = SplitText.create(el, { type: 'lines', mask: 'lines' })
    gsap.set(split.lines, { yPercent: 110 })
    if (!sections.has(section)) sections.set(section, [])
    sections.get(section).push(split)
  })

  return { hero, sections }
}

/* ============================== Hero ============================== */

function heroEntrance(heroSplits) {
  const heroEls = gsap.utils.toArray('[data-hero]')
  gsap.set(heroEls, { opacity: 0, y: 26 })

  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } })
  heroSplits.forEach((split, i) => {
    tl.to(split.lines, { yPercent: 0, duration: 0.7, stagger: 0.05 }, i * 0.08)
  })
  tl.to(heroEls, { opacity: 1, y: 0, duration: 0.6, stagger: 0.09 }, 0.15)
  tl.add(animateInstrument(), '-=0.3')
}

/* ============================ Instrument (hero visual) ============================ */
//
// A technical cross-section of a bin, not a rounded progress bar: outline,
// tick marks, a threshold line, a fill region clipped to the bin's actual
// trapezoid shape, and a sensor unit at the top emitting continuous sonar
// pulses — the product's real mechanism (an ultrasonic pulse measuring the
// echo), not decorative rings. Illustrative, captioned as such in the HTML
// — not a claim about real deployed sensor data.
//
// Fill percentage maps to the y-coordinate of the fill's top edge:
// BIN_BOTTOM_Y (0% full) down to BIN_TOP_Y (100% full) — see pctToY().

function setInstrumentState(pct, immediate) {
  const fill = document.getElementById('instrumentFill')
  const surface = document.getElementById('instrumentSurface')
  const value = document.getElementById('gaugeValue')
  const state = document.getElementById('gaugeState')
  if (!fill || !surface || !value) return

  const y = pctToY(pct)
  const height = BIN_BOTTOM_Y - y
  const color = pct >= THRESHOLD_PCT ? getVar('--signal') : getVar('--steel')

  if (immediate) {
    gsap.set(fill, { attr: { y, height }, fill: color })
    gsap.set(surface, { attr: { y1: y, y2: y } })
  }
  value.textContent = `${String(Math.round(pct)).padStart(2, '0')}%`
  if (state) {
    const past = pct >= THRESHOLD_PCT
    state.textContent = past ? 'NEEDS PICKUP' : 'NOMINAL'
    state.classList.toggle('readout-sub--nominal', !past)
  }
}

function getVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function animateInstrument() {
  const fill = document.getElementById('instrumentFill')
  const surface = document.getElementById('instrumentSurface')
  const value = document.getElementById('gaugeValue')
  const state = document.getElementById('gaugeState')
  const tl = gsap.timeline()
  if (!fill || !surface || !value) return tl

  setInstrumentState(START_PCT, true)

  const proxy = { pct: START_PCT }
  const paint = () => {
    const y = pctToY(proxy.pct)
    const height = BIN_BOTTOM_Y - y
    fill.setAttribute('y', y)
    fill.setAttribute('height', height)
    surface.setAttribute('y1', y)
    surface.setAttribute('y2', y)
    value.textContent = `${String(Math.round(proxy.pct)).padStart(2, '0')}%`
  }

  // Phase 1: rises to the threshold — normal, expected operation.
  tl.to(proxy, { pct: THRESHOLD_PCT, duration: 1.3, ease: 'power2.inOut', onUpdate: paint })
  tl.addLabel('threshold')
  // Phase 2: crosses it — the colour shift lands exactly on the moment the
  // reading becomes actionable, which is the whole point of the visual.
  tl.to(fill, { fill: getVar('--signal'), duration: 0.5, ease: 'power1.inOut' }, 'threshold')
  tl.to([surface], { stroke: getVar('--signal'), duration: 0.5, ease: 'power1.inOut' }, 'threshold')
  tl.call(() => {
    if (state) {
      state.textContent = 'NEEDS PICKUP'
      state.classList.remove('readout-sub--nominal')
    }
  }, null, 'threshold')
  tl.to(proxy, { pct: END_PCT, duration: 0.7, ease: 'power2.out', onUpdate: paint }, 'threshold+=0.1')

  return tl
}

// Continuous sonar pulses under the sensor unit — ambient, not tied to
// scroll or load state, because the story is "always listening," not "just
// pinged once." Paused off-screen as a cheap perf win, nothing more.
function sonarLoop() {
  const rings = gsap.utils.toArray('.sonar-ring')
  if (!rings.length) return

  const tl = gsap.timeline({ repeat: -1 })
  rings.forEach((ring, i) => {
    tl.fromTo(
      ring,
      { scale: 0.3, opacity: 0.85, svgOrigin: '130 29' },
      { scale: 2.4, opacity: 0, duration: 2.2, ease: 'power1.out', svgOrigin: '130 29' },
      i * 0.85,
    )
  })
  tl.totalDuration(rings.length * 0.85 + 0.2)

  ScrollTrigger.create({
    trigger: '.hero',
    start: 'top bottom',
    end: 'bottom top',
    onEnter: () => tl.play(),
    onLeave: () => tl.pause(),
    onEnterBack: () => tl.play(),
    onLeaveBack: () => tl.pause(),
  })
}

/* ============================ Scroll reveals ============================ */
//
// [data-reveal] sections fade/slide in once. Their [data-split-text]
// headline (if any) gets its own line-mask reveal at the same trigger,
// layered on top of the simpler fade so headlines read as more considered
// than the body copy around them — motion has a hierarchy, not one flat
// treatment for every element.

function scrollReveals(sectionSplits) {
  document.querySelectorAll('[data-reveal]').forEach((section) => {
    section.classList.add('reveal-hidden')
    const splits = sectionSplits.get(section)

    ScrollTrigger.create({
      trigger: section,
      start: 'top 85%',
      once: true,
      onEnter: () => {
        section.classList.remove('reveal-hidden')
        if (splits) {
          splits.forEach((split, i) => {
            gsap.to(split.lines, { yPercent: 0, duration: 0.6, ease: 'power3.out', stagger: 0.04, delay: i * 0.06 })
          })
        }
      },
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

/* ============================ Problem — compare bars ============================ */

function compareBars() {
  const groups = document.querySelectorAll('.compare-bars')
  if (!groups.length) return

  ScrollTrigger.create({
    trigger: '.compare',
    start: 'top 82%',
    once: true,
    onEnter: () => {
      groups.forEach((group, gi) => {
        const bars = group.querySelectorAll('.compare-bar')
        gsap.to(bars, {
          scaleY: 1,
          duration: 0.6,
          ease: 'power3.out',
          stagger: 0.06,
          delay: 0.15 + gi * 0.08,
        })
      })
    },
  })
}

/* ============================ How it works — scroll-scrubbed line ============================ */

function stepsProgress() {
  const steps = gsap.utils.toArray('.step')
  if (!steps.length) return

  ScrollTrigger.create({
    trigger: '.steps-wrap',
    start: 'top 70%',
    end: 'bottom 60%',
    scrub: 0.6,
    onUpdate: (self) => {
      const progress = self.progress * steps.length
      steps.forEach((step, i) => {
        const local = gsap.utils.clamp(0, 1, progress - i)
        step.style.setProperty('--fill', `${local * 100}%`)
      })
    },
  })
}

/* ============================ Count-up numbers ============================ */

function countUps({ onScroll }) {
  document.querySelectorAll('[data-count-to]').forEach((el) => {
    const to = Number(el.dataset.countTo)
    const prefix = el.dataset.prefix || ''
    const run = () => {
      const proxy = { n: 0 }
      gsap.to(proxy, {
        n: to,
        duration: 1.1,
        ease: 'power2.out',
        onUpdate: () => {
          el.textContent = prefix + Math.round(proxy.n).toLocaleString()
        },
      })
    }

    if (!onScroll) {
      el.textContent = prefix + to.toLocaleString()
      return
    }

    if (el.closest('.hero')) {
      // Hero figures ride the hero's own load timeline, not scroll —
      // handled by including them in [data-hero] and running here on a
      // short delay so they land alongside the rest of the hero entrance.
      gsap.delayedCall(0.5, run)
    } else {
      ScrollTrigger.create({
        trigger: el,
        start: 'top 88%',
        once: true,
        onEnter: run,
      })
    }
  })
}

/* ============================ Background parallax ============================ */

function bgParallax() {
  const bg = document.querySelector('.bg-texture')
  if (!bg) return
  gsap.to(bg, {
    yPercent: 12,
    ease: 'none',
    scrollTrigger: { trigger: document.body, start: 'top top', end: 'bottom bottom', scrub: true },
  })
}

/* ============================ Motion springs ============================ */
//
// Buttons and cards get real spring physics (interruptible, momentum-aware)
// instead of CSS transitions — see emil-design-eng's guidance on springs
// for anything that should feel alive under a pointer. GSAP handles
// scroll/timeline orchestration elsewhere in this file; Motion is used
// specifically for these direct-manipulation interactions, per the
// reference doc's "right tool for the job" framing.

function springButtons() {
  document.querySelectorAll('[data-spring]').forEach((el) => {
    el.addEventListener('pointerenter', () => animate(el, { scale: 1.035 }, SPRING))
    el.addEventListener('pointerleave', () => animate(el, { scale: 1 }, SPRING))
    el.addEventListener('pointerdown', () => animate(el, { scale: 0.96 }, SPRING_SNAPPY))
    el.addEventListener('pointerup', () => animate(el, { scale: 1.035 }, SPRING_SNAPPY))
  })
}

// Mouse-tracking tilt on cards — decorative, spring-interpolated so it has
// real momentum rather than snapping straight to the pointer position.
function tiltCards() {
  document.querySelectorAll('[data-tilt]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect()
      const px = (e.clientX - rect.left) / rect.width - 0.5
      const py = (e.clientY - rect.top) / rect.height - 0.5
      animate(el, { rotateX: `${py * -7}deg`, rotateY: `${px * 7}deg`, y: -4 }, SPRING)
    })
    el.addEventListener('pointerleave', () => {
      animate(el, { rotateX: '0deg', rotateY: '0deg', y: 0 }, SPRING)
    })
  })
}

/* ============================ Differentiation — Flip interaction ============================ */
//
// Clicking a card makes it the "expanded" one via a real grid reflow
// (grid-template-columns swap), animated with Flip rather than snapped —
// a functional interaction (which comparison you want to read in full),
// not decoration for its own sake. Reduced motion still gets the
// interaction, just without the animated transition.

function vsCardInteraction(useFlip) {
  const grid = document.querySelector('[data-flip-group]')
  const cards = document.querySelectorAll('[data-flip-id]')
  if (!grid || !cards.length) return

  cards.forEach((card) => {
    card.addEventListener('click', () => {
      if (card.classList.contains('vs-card--active')) return

      const state = useFlip ? Flip.getState([...cards, grid]) : null

      cards.forEach((c) => c.classList.remove('vs-card--active'))
      card.classList.add('vs-card--active')
      grid.classList.toggle('vs-grid--b-active', card.dataset.flipId === 'sensoneo')

      if (useFlip && state) {
        Flip.from(state, { duration: 0.5, ease: 'power2.inOut', absolute: false })
      }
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
