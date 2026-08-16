import { useEffect, useState } from 'react'
// Same data layer as the dashboard (simulator or live API — see
// src/dataSource.js) so both views always agree on bin state.
import { dataSource } from '../dataSource'
import { WARNING_THRESHOLD } from '../config'
import { IconCheck, IconChevronLeft } from '../icons'

const UNDO_MS = 5000

/**
 * Mobile worklist for custodial staff: every bin over the "needs attention"
 * threshold, worst first, with a big one-tap "Mark emptied" button.
 *
 * Marking is optimistic: the row disappears immediately and an Undo toast
 * shows for a few seconds; the collection is only committed to the data
 * layer when the undo window expires. Undo just cancels the pending commit.
 */
export default function Worklist({ onBack }) {
  const [bins, setBins] = useState(() => dataSource.getBins())
  useEffect(() => dataSource.subscribe(setBins), [])

  const [pendings, setPendings] = useState([]) // { id, name, timer }

  const mark = (bin) => {
    const timer = setTimeout(() => {
      dataSource.markCollected(bin.id)
      setPendings((p) => p.filter((x) => x.id !== bin.id))
    }, UNDO_MS)
    setPendings((p) => [...p, { id: bin.id, name: bin.name, timer }])
  }

  const undo = () => {
    setPendings((p) => {
      const last = p[p.length - 1]
      if (last) clearTimeout(last.timer)
      return p.slice(0, -1)
    })
  }

  const pendingIds = new Set(pendings.map((p) => p.id))
  const rows = bins
    .filter((b) => b.fillPercentage >= WARNING_THRESHOLD && !pendingIds.has(b.id))
    .sort((a, b) => b.fillPercentage - a.fillPercentage)
  const latest = pendings[pendings.length - 1]

  return (
    <div className="worklist">
      <header className="worklist-head">
        <button className="worklist-back" onClick={onBack}>
          <IconChevronLeft width={15} height={15} /> Dashboard
        </button>
        <h1>Bin worklist</h1>
        <span className="worklist-count">
          {rows.length === 0
            ? 'All clear'
            : `${rows.length} bin${rows.length === 1 ? '' : 's'} to empty`}
        </span>
      </header>

      {rows.length === 0 ? (
        <div className="work-empty">
          <span className="work-empty-badge">
            <IconCheck width={30} height={30} />
          </span>
          <p className="work-empty-title">Nothing needs attention right now</p>
          <p className="work-empty-sub">Bins appear here automatically once they pass {WARNING_THRESHOLD}% full.</p>
        </div>
      ) : (
        <ul className="work-list">
          {rows.map((bin) => (
            <li key={bin.id} className="work-row">
              <span className={`work-dot bg--${bin.status}`} />
              <div className="work-info">
                <div className="work-name">{bin.name}</div>
                <div className="work-address">{bin.address}</div>
              </div>
              <div className="work-fill">{Math.round(bin.fillPercentage)}%</div>
              <button className="work-btn" onClick={() => mark(bin)}>
                Mark emptied
              </button>
            </li>
          ))}
        </ul>
      )}

      {latest && (
        <div className="work-toast" key={latest.id}>
          <IconCheck width={18} height={18} />
          <span className="work-toast-text">
            <b>{latest.name}</b> marked emptied
          </span>
          <button className="work-undo" onClick={undo}>
            Undo
          </button>
          <span className="work-toast-bar" />
        </div>
      )}
    </div>
  )
}
