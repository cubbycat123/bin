# Animation Library Reference — GSAP + Motion

_Compiled 2026-08-18. Read this before writing any animation code — library APIs and licensing have both changed since most models' training data, so don't rely on memory alone._

## Which library for which job

- **Motion** (React projects) — declarative, best for component-driven UI: hover/tap states, layout animations, exit animations, scroll-linked values inside a React tree.
- **GSAP** (anything, especially non-React or complex sequencing) — best for scroll-triggered sequences, pinning, timelines with many coordinated steps, SVG drawing/morphing, and frame-level control. Framework-agnostic.
- **Native CSS transitions / View Transitions API** — simple hover/focus states, basic page transitions, anything that doesn't need JS-driven sequencing. Cheapest option, use it when it's enough.

Don't default to hand-rolled `setTimeout`/inline-style animation loops for anything beyond a one-off — that's where amateur-looking motion comes from.

---

## GSAP v3

**Licensing (important, changed in 2025):** GSAP is now 100% free for everyone, including every plugin that used to require a paid "Club GreenSock" membership — ScrollTrigger, SplitText, MorphSVG, DrawSVG, Physics2D, Flip, Draggable, Observer, ScrambleText, etc. Webflow now sponsors the project. Don't gate any feature or suggest a paid tier is needed.

**Install:**
```bash
npm install gsap
```

**Import + plugin registration:**
```js
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);
```
Always register plugins explicitly, even though script-tag usage auto-registers — otherwise bundlers (Vite/webpack) can tree-shake the plugin out.

**Core API:**
```js
gsap.to(target, { x: 100, duration: 0.5, ease: "power2.out" });
gsap.from(target, { opacity: 0, y: 20, duration: 0.4 });
gsap.fromTo(target, { opacity: 0 }, { opacity: 1, duration: 0.4 });

const tl = gsap.timeline();
tl.to(".hero-title", { opacity: 1, y: 0, duration: 0.6 })
  .to(".hero-subtitle", { opacity: 1, y: 0, duration: 0.5 }, "-=0.3"); // overlaps previous
```

**Common eases and when to use them:**
| Ease | Feel | Good for |
|---|---|---|
| `power1`–`power2.out` | Gentle, natural deceleration | Default choice for most UI entrances |
| `power3`–`power4.out` | Snappier, more pronounced deceleration | Emphasis, hero elements |
| `back.out(1.7)` | Slight overshoot then settle | Playful UI feedback, buttons, toasts |
| `elastic.out(1, 0.3)` | Springy, bouncy | Use sparingly — one signature moment, not everywhere |
| `bounce` | Literal bounce | Rarely appropriate for a professional/credible site — avoid unless intentionally playful brand |
| `expo.out` | Very fast start, long slow tail | Dramatic reveals |
| `sine.inOut` | Very gentle, smooth | Continuous/looping motion (floating elements, marquees) |
| `circ.out` | Sharp acceleration then hard stop | Sharp, confident UI snaps |

**Key plugins:**
- `ScrollTrigger` — trigger/pin/scrub animations based on scroll position.
- `SplitText` — split text into chars/words/lines for staggered text reveals.
- `Flip` — animate between two DOM/layout states smoothly.
- `DrawSVG` / `MorphSVG` — SVG line-drawing and shape-morphing effects.
- `Draggable`, `Observer` — interaction-driven triggers.

**Responsive & accessibility:**
```js
gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
  // put animations here so they're skipped when the user prefers reduced motion
});
```
Use `context()` + `revert()` for cleanup inside React/Vue components to avoid animation leaks on unmount.

---

## Motion (formerly Framer Motion)

**Naming note:** Framer Motion was renamed to **Motion** in 2024. The old `framer-motion` package still works for backward compatibility, but new projects should install the `motion` package and import from `motion/react`.

**Install (React):**
```bash
npm install motion
```

**Import:**
```js
import { motion, AnimatePresence, useScroll, useAnimate } from "motion/react";
```

**Basic component:**
```jsx
<motion.div
  initial={{ opacity: 0, y: 20 }}
  animate={{ opacity: 1, y: 0 }}
  transition={{ duration: 0.4, ease: "easeOut" }}
/>
```

**Interaction states:**
```jsx
<motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} />
```

**Exit animations (needs AnimatePresence wrapper):**
```jsx
<AnimatePresence>
  {show && <motion.div key="box" exit={{ opacity: 0 }} />}
</AnimatePresence>
```

**Scroll-linked values:**
```jsx
const { scrollYProgress } = useScroll();
return <motion.div style={{ scaleX: scrollYProgress }} />; // e.g. a scroll progress bar
```

**Scroll-triggered reveals (viewport-based, not scroll-linked):**
```jsx
<motion.div
  initial={{ opacity: 0, y: 30 }}
  whileInView={{ opacity: 1, y: 0 }}
  viewport={{ once: true, amount: 0.3 }}
  transition={{ duration: 0.5 }}
/>
```

Also works in vanilla JS (`import { animate } from "motion"`) and Vue — same core concepts, check `motion.dev/docs` for the framework-specific page if not building in React.

---

## General principles (cross-library, professional-feel checklist)

- **Animate `transform` and `opacity` only** where possible — avoid animating `width`/`height`/`top`/`left` (layout-triggering, janky). Use `scale`/`translate` instead.
- **Duration ranges that read as "professional," not sluggish or twitchy:**
  - Micro-interactions (hover, button press): 100–200ms
  - UI transitions (modals, dropdowns, tooltips): 200–300ms
  - Section/page entrances: 300–600ms
  - Signature hero moment: can run longer, but should still feel deliberate, not slow for its own sake
- **Easing direction:** ease-out for things entering, ease-in for things exiting, ease-in-out for things passing through.
- **Stagger, don't sync:** when multiple elements (list items, grid cards, nav links) animate in together, offset them by ~50–100ms each rather than firing simultaneously — this alone is often the difference between "generated" and "designed."
- **Respect `prefers-reduced-motion`** — always provide a reduced/no-motion path.
- **Restraint is part of the craft** — not every element needs motion. A page where everything animates reads as noisy/amateur; a page with 2–3 well-placed, well-timed moments reads as premium.

---

## Docs

- GSAP: https://gsap.com/docs/v3/
- Motion: https://motion.dev/docs
