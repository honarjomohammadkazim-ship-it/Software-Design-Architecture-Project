import { useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Tooltip, useMap, CircleMarker, GeoJSON, Pane } from 'react-leaflet';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';
import L from 'leaflet';
import { renderToStaticMarkup } from 'react-dom/server';
import { Truck, TrainFront, Plane, Ship } from 'lucide-react';

export const MODE_ICON = { truck: Truck, rail: TrainFront, air: Plane, sea: Ship };
const iconCache = new Map();
export function vehicleIcon(mode, domestic) {
  const k = mode + (domestic ? 'd' : '');
  if (!iconCache.has(k)) {
    const I = MODE_ICON[mode] || Truck;
    iconCache.set(k, L.divIcon({ className: '', html: `<div class="veh-icon ${domestic ? 'dom' : 'pulse'}">${renderToStaticMarkup(<I strokeWidth={2.4} />)}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] }));
  }
  return iconCache.get(k);
}
const hubIcon = (main) => L.divIcon({ className: '', html: `<div class="hub-icon ${main ? 'main' : ''}"></div>`, iconSize: main ? [22, 22] : [10, 10], iconAnchor: main ? [11, 11] : [5, 5] });
const pinIcon = L.divIcon({ className: '', html: '<div class="pin-icon"></div>', iconSize: [14, 14], iconAnchor: [7, 7] });

// Country shapes drawn under the map tiles, so routes still have a map behind them
// when the tile server is slow or blocked (common on weak connections in transit countries).
let land;
const landShapes = () => (land ??= feature(world, world.objects.countries));

function dark() {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (t !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

function Fit({ bounds, deps }) {
  const map = useMap();
  useEffect(() => {
    if (!bounds?.length) return undefined;
    // fit again after layout settles: a map measured at 0 px would jump to max zoom
    const go = () => { map.invalidateSize(); map.fitBounds(bounds, { padding: [30, 30], maxZoom: 7 }); };
    go();
    const t = setTimeout(go, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return null;
}

/**
 * shipments: [{ id, code, mode, leg, route:[[lat,lng,label?]], trail:[[lat,lng]], position:{lat,lng,source}, status }]
 * hubs: [{ lat, lng, name, main }]   pins: [{ lat, lng, name }]
 */
export default function TrackMap({ shipments = [], hubs = [], pins = [], className = '', fitKey, onSelect, showLabels = true, legend = true }) {
  // refit once when data first arrives (a fixed fitKey would freeze the view on the empty first render)
  const fk = `${fitKey ?? shipments.length}|${shipments.length > 0}|${hubs.length > 0}|${pins.length > 0}`;
  const bounds = useMemo(() => {
    const pts = [];
    for (const s of shipments) for (const p of s.route || []) pts.push([p[0], p[1]]);
    for (const h of hubs) pts.push([h.lat, h.lng]);
    for (const p of pins) pts.push([p.lat, p.lng]);
    return pts;
  }, [fk]); // eslint-disable-line react-hooks/exhaustive-deps
  const tiles = dark()
    ? 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png?key=cb1_5nfj_1_b4a94e5ed92e15608845bde1'
    : 'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=cb1_5nfj_1_b4a94e5ed92e15608845bde1';
  const anySim = shipments.some((s) => s.position && s.position.source !== 'device' && s.status === 'in_transit');

  return (
    <div className={`map ${className}`}>
      <MapContainer center={[30, 85]} zoom={3} scrollWheelZoom worldCopyJump style={{ height: '100%', width: '100%' }}>
        <Pane name="land" style={{ zIndex: 150 }}>
          <GeoJSON data={landShapes()} interactive={false} style={() => (dark()
            ? { color: '#10202a', weight: 0.8, fillColor: '#2a4250', fillOpacity: 1 }
            : { color: '#ffffff', weight: 0.8, fillColor: '#cfd8d4', fillOpacity: 1 })} />
        </Pane>
        <TileLayer url={tiles} attribution='&copy; OpenStreetMap contributors &copy; CARTO' />
        <Fit bounds={bounds} deps={[fk]} />
        {shipments.map((s) => {
          const route = (s.route || []).map((p) => [p[0], p[1]]);
          const dom = s.leg === 'domestic';
          return (
            <span key={s.id}>
              <Polyline positions={route} pathOptions={{ color: dom ? '#0f6e6a' : '#2c5fd6', weight: 3, opacity: .55, dashArray: '7 8' }} />
              {s.trail?.length > 1 && <Polyline positions={s.trail} pathOptions={{ color: dom ? '#0f6e6a' : '#f4b400', weight: 5, opacity: .95 }} />}
              {showLabels && (s.route || []).filter((p) => p[2]).map((p, i) => (
                <CircleMarker key={i} center={[p[0], p[1]]} radius={3.5} pathOptions={{ color: '#13202b', weight: 1.5, fillColor: '#fff', fillOpacity: 1 }}>
                  <Tooltip direction="top">{p[2]}</Tooltip>
                </CircleMarker>
              ))}
              {s.position && s.status !== 'arrived' && (
                <Marker position={[s.position.lat, s.position.lng]} icon={vehicleIcon(s.mode, dom)} eventHandlers={{ click: () => onSelect?.(s) }}>
                  <Tooltip direction="top" offset={[0, -16]}>{s.code} · {s.mode}{s.orders ? ` · ${s.orders}` : ''}</Tooltip>
                </Marker>
              )}
            </span>
          );
        })}
        {hubs.map((h, i) => (
          <Marker key={'h' + i} position={[h.lat, h.lng]} icon={hubIcon(h.main)}><Tooltip direction="top">{h.name}</Tooltip></Marker>
        ))}
        {pins.map((p, i) => (
          <Marker key={'p' + i} position={[p.lat, p.lng]} icon={pinIcon}><Tooltip direction="top">{p.name}</Tooltip></Marker>
        ))}
      </MapContainer>
      {legend && (
        <div className="map-legend">
          <span><i style={{ background: '#0f6e6a' }} /> Factory → Guangzhou hall</span>
          <span><i style={{ background: '#f4b400' }} /> Travelled abroad</span>
          <span><i style={{ background: 'repeating-linear-gradient(90deg,#2c5fd6 0 5px,transparent 5px 8px)' }} /> Planned route</span>
          {anySim && <span className="faint">GPS: simulated feed (demo)</span>}
        </div>
      )}
    </div>
  );
}
