import { BRAND } from '../config'
import { Link } from '../router'

/** Any address that isn't a page of the app: say so, and offer the way back. */
export default function NotFound() {
  return (
    <div className="empty-state page-message">
      <p className="page-message-title">There's no page at this address.</p>
      <p>The link may be mistyped, or from an older version of {BRAND.name}.</p>
      <Link className="btn btn--primary" to="/">
        Go to the dashboard
      </Link>
    </div>
  )
}
