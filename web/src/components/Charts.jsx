import { useState } from 'react';

/** Single-series vertical bars over time: one hue, 4px rounded tops, hover tooltip, recessive axis. */
export function ColumnChart({ data, x, y, format = (v) => v, height = 200, label }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...data.map((d) => d[y]));
  const W = 640, H = height, pad = { l: 8, r: 8, t: 14, b: 24 };
  const bw = (W - pad.l - pad.r) / Math.max(1, data.length);
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} style={{ display: 'block', overflow: 'visible' }}>
        {[0.5, 1].map((f) => <line key={f} x1={pad.l} x2={W - pad.r} y1={pad.t + (H - pad.t - pad.b) * (1 - f)} y2={pad.t + (H - pad.t - pad.b) * (1 - f)} stroke="var(--line-2)" />)}
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="var(--line)" />
        {data.map((d, i) => {
          const h = ((H - pad.t - pad.b) * d[y]) / max;
          const bx = pad.l + i * bw + 1;
          const w = Math.max(2, bw - 2);
          const by = H - pad.b - h;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
              {h > 0 && <path d={`M${bx},${H - pad.b} V${by + Math.min(4, h)} Q${bx},${by} ${bx + Math.min(4, w / 2)},${by} H${bx + w - Math.min(4, w / 2)} Q${bx + w},${by} ${bx + w},${by + Math.min(4, h)} V${H - pad.b} Z`} fill="var(--teal)" opacity={hover == null || hover === i ? 1 : 0.45} />}
              {(i === 0 || i === data.length - 1 || i % Math.ceil(data.length / 6) === 0) && <text x={pad.l + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{String(d[x]).slice(5)}</text>}
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div className="panel" style={{ position: 'absolute', top: -6, left: `${Math.min(80, (100 * (hover + 0.5)) / data.length)}%`, transform: 'translate(-50%,-100%)', padding: '6px 10px', fontSize: 12.5, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: 'var(--shadow)' }}>
          <b>{data[hover][x]}</b> · {format(data[hover][y])}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars for ranked categories; values printed in text ink, not series colour. */
export function BarList({ rows, value, label, format = (v) => v, sub }) {
  const max = Math.max(1, ...rows.map((r) => r[value]));
  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.map((r, i) => (
        <div key={i} title={`${r[label]}: ${format(r[value])}`}>
          <div className="row between small" style={{ marginBottom: 4 }}><span style={{ fontWeight: 600 }}>{r[label]}{sub && <span className="faint"> · {sub(r)}</span>}</span><span>{format(r[value])}</span></div>
          <div style={{ height: 8, background: 'var(--line-2)', borderRadius: 99 }}><div style={{ width: `${(100 * r[value]) / max}%`, height: '100%', background: 'var(--teal)', borderRadius: 99 }} /></div>
        </div>
      ))}
    </div>
  );
}
