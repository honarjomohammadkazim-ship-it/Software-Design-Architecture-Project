import { useState } from 'react';
import { num } from '../lib/api.js';

const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max || 1)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= max) || max; };

/** Goods in and out per day: paired bars on one scale, with a legend and a value readout. */
export function FlowChart({ data, height = 230 }) {
  const [hover, setHover] = useState(null);
  const W = 860; const H = height; const pad = { l: 44, r: 6, t: 12, b: 26 };
  const top = nice(Math.max(10, ...data.map((d) => Math.max(d.inbound, d.outbound))));
  const y = (v) => H - pad.b - ((H - pad.t - pad.b) * v) / top;
  const step = (W - pad.l - pad.r) / data.length;
  const bar = Math.min(16, Math.max(2, step * 0.38));
  const every = Math.ceil(data.length / 8);
  const column = (x, v, color) => (v > 0 ? <path d={`M${x},${H - pad.b}V${y(v) + Math.min(3, bar / 2)}q0,-${Math.min(3, bar / 2)} ${Math.min(3, bar / 2)},-${Math.min(3, bar / 2)}h${bar - 2 * Math.min(3, bar / 2)}q${Math.min(3, bar / 2)},0 ${Math.min(3, bar / 2)},${Math.min(3, bar / 2)}V${H - pad.b}Z`} fill={color} /> : null);
  const d = hover == null ? null : data[hover];
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="row between small" style={{ marginBottom: 6 }}>
        <span className="row" style={{ gap: 16 }}><span className="key"><i style={{ background: 'var(--teal)' }} />Units in</span><span className="key"><i style={{ background: 'var(--signal)' }} />Units out</span></span>
        <span className="muted" aria-live="polite">{d ? `${d.day}: ${num(d.inbound)} in, ${num(d.outbound)} out` : 'Point at a day for its numbers'}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Units received and dispatched per day" style={{ display: 'block' }} onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={pad.l} x2={W - pad.r} y1={y(top * f)} y2={y(top * f)} stroke={f ? 'var(--line-2)' : 'var(--line)'} /><text x={pad.l - 8} y={y(top * f) + 4} textAnchor="end" fontSize="11.5" fill="var(--ink-3)">{num(top * f)}</text></g>)}
        {data.map((r, i) => {
          const x = pad.l + i * step;
          return (
            <g key={r.day} onMouseEnter={() => setHover(i)}>
              <rect x={x} y={pad.t} width={step} height={H - pad.t - pad.b} fill={hover === i ? 'var(--line-2)' : 'transparent'} />
              {column(x + step / 2 - bar - 1, r.inbound, 'var(--teal)')}{column(x + step / 2 + 1, r.outbound, 'var(--signal)')}
              {i % every === 0 && <text x={x + step / 2} y={H - 8} textAnchor="middle" fontSize="11.5" fill="var(--ink-3)">{r.day.slice(5)}</text>}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/** Change against the previous period. `good` says which direction is an improvement. */
export function Delta({ now, before, good, unit = '' }) {
  if (now == null || before == null) return <span className="faint">no earlier value</span>;
  const diff = +(now - before).toFixed(1);
  const tone = !diff || !good ? 'var(--ink-3)' : (diff > 0) === (good === 'up') ? 'var(--ok)' : 'var(--stamp)';
  return <span className="small" style={{ color: tone, fontWeight: 600 }}>{diff > 0 ? '+' : ''}{num(diff)}{unit} <span className="faint">vs {num(before)}{unit}</span></span>;
}
