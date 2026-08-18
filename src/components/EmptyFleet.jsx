import { BRAND } from '../config'
import { Logo, IconPlus, IconWifiOff } from '../icons'

/**
 * What every view shows when there are no bins to show.
 *
 * With the simulator gone the app genuinely starts empty — nothing exists
 * until a device is provisioned and reports — so "zero bins" is the normal
 * first-run state, not an error. It does have two very different causes
 * though, and a blank panel would leave you guessing which one you're
 * looking at:
 *
 *   connection === 'offline'  the backend isn't answering
 *   otherwise                 the backend is fine, the fleet is empty
 */
export default function EmptyFleet({ connection, onAdd }) {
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
      <p className="fleet-empty-lead">
        {BRAND.name} shows what your sensors report, and none are registered. Provision a bin to
        give a device somewhere to report to — it'll appear here the moment its first uplink
        lands.
      </p>

      <ol className="fleet-empty-steps">
        <li>
          <strong>Register the bin and its sensor.</strong> Use the button below, or{' '}
          <code>POST /api/bins</code> with a name, coordinates and the device's serial.
        </li>
        <li>
          <strong>Point the sensor at the uplink endpoint.</strong> Configure your LoRaWAN network
          server's webhook to <code>POST /api/uplink</code>, with the shared secret from{' '}
          <code>.env</code> in an <code>X-Uplink-Secret</code> header.
        </li>
        <li>
          <strong>No hardware yet?</strong> The stand-in sensor posts to that same endpoint:
          <code className="fleet-empty-cmd">
            node server/simulate-uplink.js SN-2601 --watch --every=5s
          </code>
        </li>
      </ol>

      <button className="btn btn--primary" onClick={onAdd}>
        <IconPlus width={16} height={16} /> Register a bin
      </button>
    </div>
  )
}
