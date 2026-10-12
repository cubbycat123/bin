import './fonts.js'
import './style.css'

/* ------------------------------------------------------------ nav --------
   The pill gets a shadow once the page moves under it. */
const sentinel = document.createElement('div')
sentinel.style.cssText = 'position:absolute;top:0;height:24px;width:1px;pointer-events:none'
document.body.prepend(sentinel)
new IntersectionObserver(([entry]) => {
  document.documentElement.classList.toggle('is-scrolled', !entry.isIntersecting)
}).observe(sentinel)

/* ------------------------------------------------------- reveals --------
   Each .reveal fades up once, the first time it comes into view. */
const revealer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('is-visible')
      revealer.unobserve(entry.target)
    }
  },
  { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
)
document.querySelectorAll('.reveal').forEach((el) => revealer.observe(el))

/* Explanations that play when seen ([data-play]): `played` once, `playing`
   while on screen, so looping ones stop when nobody's looking. */
const player = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      entry.target.classList.toggle('playing', entry.isIntersecting)
      if (entry.isIntersecting) entry.target.classList.add('played')
    }
  },
  { threshold: 0.35 },
)
document.querySelectorAll('[data-play]').forEach((el) => player.observe(el))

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
  const update = () => {
    const bins = Number(range.value)
    count.value = bins
    once.textContent = money(bins * 100)
    month.textContent = money(bins * 10)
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

