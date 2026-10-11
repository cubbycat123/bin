import { useEffect, useMemo, useState } from 'react'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts'
import { StatusPill } from './bits'
import { IconX, IconCheck, IconDownload, IconTrash, IconBattery, IconWifi, IconWifiOff } from '../icons'
import { FULL_THRESHOLD } from '../config'
import { dataSource } from '../dataSource'
import { useDialog, useNow } from '../hooks'
import { timeAgo, formatDateShort, formatDateTime, downloadCsv, cx, cssVar, statusColor } from '../utils'

/** Pickups recorded in the visible history — the "Mark emptied" taps, which
 * the server stores as their own readings. Not inferred from a drop in fill
 * level: a sensor can drop for other reasons (settling, a re-calibration),
 * and a drop nobody recorded isn't a pickup we can vouch for. */
function countCollections(points) {
  return points.filter((p) => p.source === 'collection').length
}

export default function BinDetail({ bin, onClose, onCollect, onRemove, collectPending = false }) {
  const [rangeDays, setRangeDays] = useState(7)
  const [history, setHistory] = useState(null) // null while loading
  const [historyError, setHistoryError] = useState(null)
  const now = useNow()
  const panelRef = useDialog(onClose)

  // History lives on the server, not on the bin — a fleet snapshot would be
  // enormous if every bin dragged its readings along. Refetched when a new
  // uplink moves lastUpdated, which is what makes the chart grow live.
  useEffect(() => {
    let cancelled = false
    setHistoryError(null)
    dataSource
      .getHistory(bin.id, rangeDays)
      .then((points) => {
        if (!cancelled) setHistory(points)
      })
      .catch((err) => {
        if (cancelled) return
        setHistory([])
        setHistoryError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [bin.id, rangeDays, bin.lastUpdated])

  const points = history ?? []
  const data = points.map((p) => ({ t: p.timestamp, fill: p.fillPercentage }))

  // Recharts wants literal colours, so the chart pulls them from the same
  // custom properties as the rest of the UI rather than carrying its own.
  const chart = useMemo(
    () => ({
      grid: cssVar('--grey-100'),
      axis: cssVar('--faint'),
      border: cssVar('--line-strong'),
      surface: cssVar('--surface'),
      full: cssVar('--full'),
      series: statusColor(bin.status),
    }),
    [bin.status],
  )

  const exportCsv = () => {
    downloadCsv(
      `${bin.name.replace(/\W+/g, '-').toLowerCase()}-history-${rangeDays}d.csv`,
      [
        // Both clocks: when the sensor took the reading, and when this server
        // received it. They differ whenever an uplink is delayed or replayed.
        // `source` tells a recorded pickup ("collection", fill set to 0 by a
        // person) apart from a sensor that actually measured 0.
        ['device_time', 'received_at', 'fill_percentage', 'battery_percentage', 'source'],
        ...points.map((p) => [
          p.deviceTime ? new Date(p.deviceTime).toISOString() : '',
          new Date(p.receivedAt).toISOString(),
          p.fillPercentage,
          p.batteryPercentage ?? '',
          p.source ?? '',
        ]),
      ],
    )
  }

  return (
    <>
      <div className="detail-overlay" onClick={onClose} />
      <aside
        className="detail-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bin-detail-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <header className="detail-header">
          <div>
            <h2 id="bin-detail-title">{bin.name}</h2>
            <span className="bin-address">{bin.address}</span>
          </div>
          <div className="detail-header-right">
            <StatusPill status={bin.status} />
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <IconX />
            </button>
          </div>
        </header>

        <div className="detail-body">
          <div className="stat-tiles">
            <div className={cx('stat-tile', `edge--${bin.status}`)}>
              <span className="stat-value">{Math.round(bin.fillPercentage)}%</span>
              <span className="stat-label">Fill level</span>
            </div>
            <div className="stat-tile">
              <span className="stat-value">
                <IconBattery level={bin.batteryPercentage} width={20} height={20} />
                {Math.round(bin.batteryPercentage)}%
              </span>
              <span className="stat-label">Battery</span>
            </div>
            <div className="stat-tile">
              <span className="stat-value stat-value--sm">
                {bin.status === 'offline' ? <IconWifiOff width={16} height={16} /> : <IconWifi width={16} height={16} />}
                {timeAgo(bin.lastUpdated, now)}
              </span>
              <span className="stat-label">Last signal</span>
            </div>
          </div>

          <div className="chart-card">
            <div className="chart-card-head">
              <h3>Fill level history</h3>
              <div className="seg-control">
                {[7, 30].map((d) => (
                  <button
                    key={d}
                    className={cx('seg', rangeDays === d && 'seg--active')}
                    onClick={() => setRangeDays(d)}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>

            {history === null ? (
              <p className="chart-note">Loading readings…</p>
            ) : historyError ? (
              <p className="chart-note chart-note--error">Couldn't load history: {historyError}</p>
            ) : data.length === 0 ? (
              <p className="chart-note">
                No readings in the last {rangeDays} days. The chart fills in as this device
                reports.
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={190}>
                <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                  {/* No gradient fill, no dots, no shadow — just the trace.
                      Its colour is this bin's status colour, so a full bin's
                      line is the same red as its badge. */}
                  <CartesianGrid vertical={false} stroke={chart.grid} strokeWidth={1} />
                  <XAxis
                    dataKey="t"
                    type="number"
                    scale="time"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={formatDateShort}
                    tick={{ fontSize: 11, fill: chart.axis }}
                    minTickGap={42}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: chart.axis }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={formatDateTime}
                    formatter={(v) => [`${v}%`, 'Fill level']}
                    cursor={{ stroke: chart.axis, strokeWidth: 1 }}
                    contentStyle={{
                      borderRadius: 4,
                      border: `1px solid ${chart.border}`,
                      background: chart.surface,
                      boxShadow: 'none',
                      fontSize: 12,
                      padding: '6px 8px',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                    labelStyle={{ color: chart.axis, marginBottom: 2 }}
                  />
                  <ReferenceLine
                    y={FULL_THRESHOLD}
                    stroke={chart.full}
                    strokeDasharray="3 3"
                    strokeWidth={1}
                    label={{
                      value: `Full ${FULL_THRESHOLD}%`,
                      fill: chart.full,
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="fill"
                    stroke={chart.series}
                    strokeWidth={1.75}
                    fill="none"
                    dot={false}
                    activeDot={{ r: 3, strokeWidth: 0, fill: chart.series }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          <dl className="info-list">
            <div><dt>Container type</dt><dd>{bin.type}</dd></div>
            <div><dt>Capacity</dt><dd>{bin.capacityLiters.toLocaleString()} L</dd></div>
            <div><dt>Sensor ID</dt><dd>{bin.deviceId}</dd></div>
            <div><dt>Network</dt><dd>{bin.network}</dd></div>
            {/* The frame counter is how uplink loss is tracked — a jump in it
                means readings never made it. Handy when a device looks flaky. */}
            <div><dt>Frame counter</dt><dd>{bin.lastFCnt ?? '—'}</dd></div>
            <div><dt>Coordinates</dt><dd>{bin.lat.toFixed(4)}, {bin.lng.toFixed(4)}</dd></div>
            <div><dt>Readings ({rangeDays} d)</dt><dd>{points.length}</dd></div>
            <div><dt>Collections ({rangeDays} d)</dt><dd>{countCollections(points)}</dd></div>
          </dl>
        </div>

        <footer className="detail-actions">
          {/* While the undo toast is up, show that it's done rather than
              inviting a second click. */}
          <button className="btn btn--primary" onClick={onCollect} disabled={collectPending}>
            <IconCheck width={15} height={15} /> {collectPending ? 'Marked collected' : 'Mark collected'}
          </button>
          <button className="btn btn--ghost" onClick={exportCsv} disabled={points.length === 0}>
            <IconDownload width={15} height={15} /> Export CSV
          </button>
          <button className="btn btn--danger" onClick={onRemove}>
            <IconTrash width={15} height={15} /> Remove
          </button>
        </footer>
      </aside>
    </>
  )
}
