import { useEffect, useRef, useState } from 'react'

/**
 * Keyboard and focus behaviour every dialog/panel needs: Escape closes it,
 * focus moves into it when it opens (unless a field inside already took it
 * with autoFocus), and goes back to whatever opened it when it closes — so a
 * keyboard or screen-reader user isn't left at the top of the page.
 *
 * Returns a ref for the dialog's container, which needs tabIndex={-1}.
 */
export function useDialog(onClose) {
  const ref = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement
    const node = ref.current
    if (node && !node.contains(document.activeElement)) node.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && document.contains(opener)) opener.focus()
    }
  }, [])

  return ref
}

/** The browser tab's title: "<page> · Binlet", so tabs and history entries
 * say which page they are. */
export function useDocumentTitle(page) {
  useEffect(() => {
    document.title = page ? `${page} · ${TITLE_SUFFIX}` : TITLE_SUFFIX
  }, [page])
}
const TITLE_SUFFIX = import.meta.env.MODE === 'demo' ? 'Binlet live demo' : 'Binlet'

/**
 * The current time, refreshed every `intervalMs`. For components that show
 * relative times ("5 min ago"): without it those labels only change when some
 * unrelated update happens to re-render them, so a bin that went quiet keeps
 * saying "just now" for as long as nothing else moves.
 */
export function useNow(intervalMs = 30 * 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
