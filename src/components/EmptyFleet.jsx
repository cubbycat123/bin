import { BRAND } from '../config'
import { Logo, IconPlus, IconWifiOff } from '../icons'

/**
 * What every view shows when there are no bins to show.
 *
 * The app starts empty until a real device is registered or a simulated
 * fleet is created. "Zero bins" is a normal first-run state. It does have
 * two very different causes
 * though, and a blank panel would leave you guessing which one you're
 * looking at:
 *
 *   connection === 'offline'  the backend isn't answering
 *   otherwise                 the backend is fine, the fleet is empty
 */
export default function EmptyFleet({ connection, onAdd, onSimulate }) {
  if (connection === 'offline') {
    return (
      <div className="fleet-empty">
        <span className="fleet-empty-badge fleet-empty-badge--off">
          <IconWifiOff width={26} height={26} />
        </span>
        <h2>Can't reach the backend</h2>
        <p className="fleet-empty-lead">
          The dashboard is running but nothing is answering on <code>/api</code>. Live readings
          arrive over a WebSocket from the BinSight server — without it there's no data to show.
        </p>
        <ol className="fleet-empty-steps">
          <li>
            Start it with <code>npm run dev</code>, which runs the backend alongside this page.
          </li>
          <li>
            Check the terminal for a startup error — the server refuses to boot if{' '}
            <code>BINSIGHT_UPLINK_SECRET</code> is unset. Copy <code>.env.example</code> to{' '}
            <code>.env</code> and set one.
          </li>
        </ol>
        <p className="fleet-empty-foot">Reconnecting automatically.</p>
      </div>
    )
  }

  return (
    <div className="fleet-empty">
      <span className="fleet-empty-badge">
        <Logo width={30} height={30} />
      </span>
      <h2>No devices provisioned yet</h2>
      {/* onSimulate is absent when the server has demo bins turned off
          (the default in production): offer only the real path then. */}
      {onSimulate ? (
        <>
          <p className="fleet-empty-lead">
            {BRAND.name} can show live sensor readings or a simulated fleet. Choose how many demo
            bins to create, or register a real device.
          </p>
          <p className="fleet-empty-foot">Create a simulated fleet to explore the dashboard, or register a real bin.</p>
        </>
      ) : (
        <p className="fleet-empty-lead">
          Register a bin and its sensor ID. Its readings appear here as soon as the sensor reports.
        </p>
      )}
      <div className="fleet-empty-actions">
        {onSimulate && (
          <button className="btn btn--primary" onClick={onSimulate}>
            Simulate bins
          </button>
        )}
        <button className={onSimulate ? 'btn btn--ghost' : 'btn btn--primary'} onClick={onAdd}>
          <IconPlus width={16} height={16} /> Register a bin
        </button>
      </div>
    </div>
  )
}
