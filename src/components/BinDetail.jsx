import { useEffect, useState } from 'react'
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
import { timeAgo, formatDateShort, formatDateTime, downloadCsv, cx } from '../utils'

/** Count collection events in the visible history (a sharp fill-level drop). */
function countCollections(points) {
  let count = 0
  for (let i = 1; i < points.length; i++) {
    if (points[i - 1].fillPercentage - points[i].fillPercentage >= 25) count++
  }
  return count
}

export default function BinDetail({ bin, onClose, onCollect, onRemove }) {
  const [rangeDays, setRangeDays] = useState(7)
  const [history, setHistory] = useState(null) // null while loading
  const [historyError, setHistoryError] = useState(null)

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

  const exportCsv = () => {
    downloadCsv(
      `${bin.name.replace(/\W+/g, '-').toLowerCase()}-history-${rangeDays}d.csv`,
      [
        // Both clocks: when the sensor took the reading, and when this server
        // received it. They differ whenever an uplink is delayed or replayed.
        ['device_time', 'received_at', 'fill_percentage', 'battery_percentage'],
        ...points.map((p) => [
          p.deviceTime ? new Date(p.deviceTime).toISOString() : '',
          new Date(p.receivedAt).toISOString(),
          p.fillPercentage,
          p.batteryPercentage ?? '',
        ]),
      ],
    )
  }

  return (
    <>
      <div className="detail-overlay" onClick={onClose} />
      <aside className="detail-panel">
        <header className="detail-header">
          <div>
            <h2>{bin.name}</h2>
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
                {timeAgo(bin.lastUpdated)}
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
              <ResponsiveContainer width="100%" height={210}>
                <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
                  <defs>
                    <linearGradient id="fillGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0d9488" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#0d9488" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e9e7" />
                  <XAxis
                    dataKey="t"
                    type="number"
                    scale="time"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={formatDateShort}
                    tick={{ fontSize: 11, fill: '#5b7280' }}
                    minTickGap={42}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#5b7280' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={formatDateTime}
                    formatter={(v) => [`${v}%`, 'Fill level']}
                    contentStyle={{ borderRadius: 10, border: '1px solid #e2e9e7', fontSize: 12 }}
                  />
                  <ReferenceLine
                    y={FULL_THRESHOLD}
                    stroke="#dc2626"
                    strokeDasharray="4 4"
                    label={{ value: 'Full', fill: '#dc2626', fontSize: 10, position: 'insideTopRight' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="fill"
                    stroke="#0d9488"
                    strokeWidth={2}
                    fill="url(#fillGrad)"
                    dot={false}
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
          <button className="btn btn--primary" onClick={onCollect}>
            <IconCheck width={15} height={15} /> Mark collected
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
