import { Link, BackLink } from '../router'
import { IconChevronLeft } from '../icons'
import { pageLabel } from '../pages'

/** "‹ Dashboard": back to whichever page led here. */
export function PageBack() {
  return (
    <BackLink className="page-back" fallback="/">
      {(to) => (
        <>
          <IconChevronLeft width={14} height={14} /> {pageLabel(to)}
        </>
      )}
    </BackLink>
  )
}

/**
 * Stands in for a bin's page: while it loads, or for a bin id that isn't (or
 * is no longer) registered. Kept apart from BinPage, which carries the chart
 * library and loads on first use.
 */
export function MissingBin({ loading }) {
  return (
    <div className="bin-page">
      <PageBack />
      <div className="empty-state page-message" role={loading ? 'status' : undefined}>
        {loading ? (
          <p>Loading…</p>
        ) : (
          <>
            <p className="page-message-title">This bin isn't registered.</p>
            <p>It may have been removed, or the link is mistyped.</p>
            <Link className="btn btn--primary" to="/">
              Go to the dashboard
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
