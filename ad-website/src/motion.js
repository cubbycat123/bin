// The site's motion, with GSAP (gsap.com; free, plugins included).
//
// A few moments rather than everything moving: the hero comes in once,
// headings rise into place line by line, and cards come up as they're
// reached. Three things follow the scroll: the statement lighting up word by
// word, the wide photo opening out, and the demo coming forward.
//
// The page is complete without any of it. With reduced motion asked for, or
// without JavaScript, nothing starts hidden; if this script never gets going,
// index.html shows everything after four seconds.

import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'

gsap.registerPlugin(ScrollTrigger, SplitText)
// Phones resize the window as their address bar slides away; that's not a
// reason to re-measure every trigger.
ScrollTrigger.config({ ignoreMobileResize: true })

const root = document.documentElement
const EASE = 'expo.out'
let active = false

/* Lines that rise into place, each from behind its own lower edge, then go
   back to plain text. */
function riseLines(element, vars) {
  gsap.set(element, { opacity: 1 })
  return SplitText.create(element, {
    type: 'lines',
    mask: 'lines',
    linesClass: 'split-line',
    // Until it has played, a change of width re-splits it into the new lines.
    autoSplit: true,
    onSplit: (split) =>
      gsap.from(split.lines, {
        yPercent: 120,
        duration: 1.2,
        ease: EASE,
        stagger: 0.09,
        ...vars,
        onComplete: () => requestAnimationFrame(() => split.revert()),
      }),
  })
}

/* --------------------------------------------------------------- hero ---- */

// Pages without the photo hero (the investors page): what's at the top comes
// up in order, once.
function pageIntro() {
  const items = gsap.utils.toArray('[data-intro]')
  if (!items.length) return
  gsap.fromTo(items, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 1.2, ease: EASE, stagger: 0.08, clearProps: 'transform' })
}

function intro() {
  const hero = document.querySelector('.hero-card')
  if (!hero) return pageIntro()
  const $ = (selector) => hero.querySelector(selector)
  const media = $('.hero-media')
  const h1 = $('h1')
  const actions = $('.hero-actions')
  const tag = $('.hero-tag')

  // The photo settles in once it's ready, which may be after the rest.
  const photoIn = gsap
    .timeline({ paused: true })
    .fromTo(media, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: 'power2.out' }, 0)
    .fromTo(media, { scale: 1.12 }, { scale: 1, duration: 2.4, ease: EASE, clearProps: 'transform' }, 0)
  $('.hero-photo')
    .decode()
    .catch(() => {})
    .then(() => active && photoIn.play())

  const lines = SplitText.create(h1, { type: 'lines', mask: 'lines', linesClass: 'split-line' })
  gsap.set([h1, actions, tag].filter(Boolean), { opacity: 1 })

  const tl = gsap.timeline({ defaults: { duration: 1.2, ease: EASE }, onComplete: () => lines.revert() })
  tl.fromTo('.nav', { opacity: 0, y: -12 }, { opacity: 1, y: 0, clearProps: 'transform' }, 0)
    .fromTo($('.hero-copy .chip'), { opacity: 0, y: 16 }, { opacity: 1, y: 0, clearProps: 'transform' }, 0.1)
    .from(lines.lines, { yPercent: 120, duration: 1.3, stagger: 0.1 }, 0.15)
    .fromTo($('.hero-lead'), { opacity: 0, y: 18 }, { opacity: 1, y: 0, clearProps: 'transform' }, 0.4)
    // The buttons give their transform back, for their press.
    .fromTo(actions.children, { opacity: 0, y: 18 }, { opacity: 1, y: 0, stagger: 0.08, clearProps: 'all' }, 0.5)
    .fromTo($('.board'), { opacity: 0, y: 64, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 1.5, clearProps: 'transform' }, 0.3)
  if (tag) {
    tl.from($('.hero-tag-ring'), { opacity: 0, scale: 0.3, duration: 0.7, ease: 'back.out(2.5)' }, 1)
      .from($('.hero-tag-line'), { scaleX: 0, transformOrigin: '0% 50%', duration: 0.6, ease: 'power3.inOut' }, 1.15)
      .from($('.hero-tag-card'), { opacity: 0, x: -12, duration: 0.9 }, 1.35)
  }
}

/* ------------------------------------------------------ on the way down -- */

function headings() {
  for (const heading of document.querySelectorAll('[data-split]')) {
    riseLines(heading, { scrollTrigger: { trigger: heading, start: 'top 88%', once: true } })
  }
}

// Cards, labels and paragraphs come up into place as they're reached; the
// ones reached together, one after another. Photos in them settle as they
// arrive.
function reveals() {
  const items = gsap.utils.toArray('[data-reveal]')
  gsap.set(items, { opacity: 0, y: (i, el) => (el.offsetHeight > 160 ? 56 : 20) })
  ScrollTrigger.batch(items, {
    start: 'top 92%',
    once: true,
    onEnter: (batch) => {
      gsap.to(batch, { opacity: 1, y: 0, duration: 1.1, ease: EASE, stagger: 0.08, clearProps: 'transform' })
      const photos = batch.flatMap((el) => [...el.querySelectorAll('img')])
      if (photos.length) {
        gsap.fromTo(photos, { scale: 1.12 }, { scale: 1, duration: 1.6, ease: EASE, stagger: 0.08, clearProps: 'transform' })
      }
    },
  })
}

function moments() {
  // The statement lights up word by word as it's read.
  const statement = document.querySelector('.statement')
  if (statement) {
    const { words } = SplitText.create(statement, { type: 'words', wordsClass: 'split-word' })
    gsap.fromTo(words, { opacity: 0.15 }, {
      opacity: 1,
      ease: 'none',
      stagger: 0.1,
      scrollTrigger: { trigger: statement, start: 'top 85%', end: 'bottom 50%', scrub: 0.6 },
    })
  }

  // The fleet's dot grid fills from the bottom, like the bins. (Its dots are
  // redrawn as readings come in; the clip is on the grid, so it carries on.)
  const grid = document.querySelector('[data-matrix-grid]')
  if (grid) {
    gsap.fromTo(grid, { clipPath: 'inset(100% 0% 0% 0%)' }, {
      clipPath: 'inset(0% 0% 0% 0%)',
      duration: 1.6,
      delay: 0.2,
      ease: 'power2.inOut',
      clearProps: 'clipPath',
      scrollTrigger: { trigger: grid, start: 'top 95%', once: true },
    })
  }

  // The wide photo opens out to the full width, and drifts inside its frame.
  const wide = document.querySelector('.wide-photo')
  if (wide) {
    const span = { trigger: wide, start: 'top bottom' }
    gsap.fromTo(wide, { clipPath: 'inset(0% 6% 0% 6% round 22px)' }, {
      clipPath: 'inset(0% 0% 0% 0% round 22px)',
      ease: 'none',
      scrollTrigger: { ...span, end: 'top 35%', scrub: 0.6 },
    })
    gsap.fromTo(wide.querySelector('img'), { yPercent: -6, scale: 1.16 }, {
      yPercent: 6,
      scale: 1.16,
      ease: 'none',
      scrollTrigger: { ...span, end: 'bottom top', scrub: true },
    })
  }

  // Each day's bar rises to how full the bin was, the month in order.
  for (const cal of document.querySelectorAll('.cal')) {
    gsap.from(cal.querySelectorAll('.cal-bar'), {
      scaleY: 0,
      duration: 1,
      ease: EASE,
      stagger: 0.02,
      clearProps: 'transform',
      scrollTrigger: { trigger: cal, start: 'top 85%', once: true },
    })
  }

  // The demo comes forward as it's scrolled to.
  const stage = document.querySelector('.demo-stage')
  if (stage) {
    gsap.fromTo(stage, { scale: 0.9, y: 48 }, {
      scale: 1,
      y: 0,
      ease: 'none',
      scrollTrigger: { trigger: stage, start: 'top bottom', end: 'top 30%', scrub: 0.8 },
    })
  }

  // The name in the footer, letter by letter. It stays split afterwards:
  // put back together, its letters would close up a few pixels (kerning),
  // and that last nudge would show.
  const mark = document.querySelector('.footer-mark')
  if (mark) {
    const { chars } = SplitText.create(mark, { type: 'chars', charsClass: 'split-char', aria: 'none' })
    gsap.from(chars, {
      yPercent: 80,
      opacity: 0,
      duration: 1.4,
      ease: EASE,
      stagger: 0.06,
      scrollTrigger: { trigger: mark, start: 'top 98%', once: true },
    })
  }
}

/* ---------------------------------------------------------- questions ---- */

// Answers open and close smoothly rather than jumping. Without motion, the
// browser's own open and close.
function accordion() {
  for (const details of document.querySelectorAll('.faq details')) {
    const answer = details.querySelector('.faq-a')
    let tween
    details.querySelector('summary').addEventListener('click', (event) => {
      if (!active || !answer) return
      event.preventDefault()
      const from = details.open ? answer.offsetHeight : 0
      const closing = details.open && !details.classList.contains('is-closing')
      tween?.kill()
      if (closing) {
        details.classList.add('is-closing')
        tween = gsap.fromTo(answer, { height: from }, {
          height: 0,
          duration: 0.3,
          ease: 'power2.out',
          onComplete: () => {
            details.open = false
            details.classList.remove('is-closing')
            gsap.set(answer, { clearProps: 'height' })
          },
        })
      } else {
        details.classList.remove('is-closing')
        details.open = true
        tween = gsap.fromTo(answer, { height: from }, {
          height: 'auto',
          duration: 0.45,
          ease: EASE,
          onComplete: () => gsap.set(answer, { clearProps: 'height' }),
        })
      }
    })
  }
}

/** A fresh set of rows on the hero board (first contact, or the demo's Reset), top to bottom. */
export function rowsIn(rows) {
  if (active) gsap.fromTo(rows, { opacity: 0 }, { opacity: 1, duration: 0.6, ease: 'power2.out', stagger: 0.05 })
}

/* -------------------------------------------------------------- start ---- */

if (!root.classList.contains('no-motion')) {
  // index.html's four-second fallback can stand down.
  root.classList.add('motion')
  accordion()
  // Lines are split where the page's own typeface breaks them, so wait for
  // it (briefly: it's preloaded).
  const fonts = Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 800))])
  const mm = gsap.matchMedia()
  fonts.then(() => {
    try {
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        active = true
        intro()
        headings()
        reveals()
        moments()
        return () => {
          active = false
        }
      })
    } catch (error) {
      // Better a still page than a half-hidden one.
      active = false
      mm.revert()
      root.classList.add('no-motion')
      console.error(error)
    }
  })
}
