import { StatusPill, FillBar } from './bits'
import { IconAlert, IconWifiOff, IconBattery, IconCheck, IconMapPin } from '../icons'
import { LOW_BATTERY_THRESHOLD } from '../config'
import { needsCollection } from '../status'
import { useNow } from '../hooks'
import { timeAgo } from '../utils'

function AlertRow({ bin, children, onSelect }) {
  return (
    <div className="alert-row">
      <button className="alert-row-main" onClick={() => onSelect(bin.id)}>
        <span className="bin-name">
          {bin.name}
          {bin.simulated && <span className="demo-label"> · Demo</span>}
        </span>
        <span className="bin-address">{bin.address}</span>
      </button>
      {children}
    </div>
  )
}

export default function AlertsPanel({ bins, onSelect, onLocate, onCollect }) {
  const now = useNow()
  // The same bins as the crew worklist and the route (needsCollection), worst
  // first — not a stricter "full only" list that disagreed with them.
  const full = bins.filter(needsCollection).sort((a, b) => b.fillPercentage - a.fillPercentage)
  const offline = bins.filter((b) => b.status === 'offline')
  const lowBattery = bins.filter(
    (b) => b.status !== 'offline' && b.batteryPercentage < LOW_BATTERY_THRESHOLD,
  )

  const allClear = full.length === 0 && offline.length === 0 && lowBattery.length === 0

  return (
    <div className="alerts">
      {allClear && (
        <div className="empty-state">
          <IconCheck width={28} height={28} />
          <p>All clear — nothing needs attention right now.</p>
        </div>
      )}

      {full.length > 0 && (
        <section className="alert-section alert-section--full">
          <h2>
            <IconAlert width={16} height={16} /> Needs collection today
            <span className="section-count">{full.length}</span>
          </h2>
          {full.map((bin) => (
            <AlertRow key={bin.id} bin={bin} onSelect={onSelect}>
              <div className="alert-row-fill">
                <FillBar value={bin.fillPercentage} status={bin.status} />
              </div>
              <div className="alert-row-actions">
                <button className="btn btn--ghost" onClick={() => onLocate(bin.id)}>
                  <IconMapPin width={14} height={14} /> Locate
                </button>
                <button className="btn btn--primary" onClick={() => onCollect(bin.id)}>
                  <IconCheck width={14} height={14} /> Mark collected
                </button>
              </div>
            </AlertRow>
          ))}
        </section>
      )}

      {offline.length > 0 && (
        <section className="alert-section">
          <h2>
            <IconWifiOff width={16} height={16} /> Sensors offline
            <span className="section-count">{offline.length}</span>
          </h2>
          {offline.map((bin) => (
            <AlertRow key={bin.id} bin={bin} onSelect={onSelect}>
              <span className="alert-row-note">Last signal {timeAgo(bin.lastUpdated, now)}</span>
              <StatusPill status="offline" />
            </AlertRow>
          ))}
        </section>
      )}

      {lowBattery.length > 0 && (
        <section className="alert-section">
          <h2>
            <IconBattery level={10} width={17} height={17} /> Low battery
            <span className="section-count">{lowBattery.length}</span>
          </h2>
          {lowBattery.map((bin) => (
            <AlertRow key={bin.id} bin={bin} onSelect={onSelect}>
              <span className="alert-row-note">
                {Math.round(bin.batteryPercentage)}% remaining — schedule sensor service
              </span>
              <StatusPill status={bin.status} />
            </AlertRow>
          ))}
        </section>
      )}
    </div>
  )
}
