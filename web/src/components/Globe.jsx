import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';

const CAN = [23.13, 113.26];
const DESTS = [
  [34.55, 69.2], [36.71, 67.11], [34.35, 62.2], [33.68, 73.05], [24.86, 67.0], [35.69, 51.39], [25.2, 55.27],
  [24.71, 46.68], [25.29, 51.53], [41.0, 28.98], [51.43, 6.76], [52.23, 21.01], [45.46, 9.19],
];

function ll2v(lat, lng, r) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

function landTexture(dark) {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = dark ? '#10202a' : '#dfe7e4';
  g.fillRect(0, 0, W, H);
  // latitude / longitude graticule like a navigation chart
  g.strokeStyle = dark ? 'rgba(255,255,255,.06)' : 'rgba(19,32,43,.07)';
  g.lineWidth = 1;
  for (let x = 0; x <= W; x += W / 24) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y <= H; y += H / 12) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  const land = feature(world, world.objects.countries);
  const px = ([lng, lat]) => [((lng + 180) / 360) * W, ((90 - lat) / 180) * H];
  for (const f of land.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const isChina = f.id === '156';
    g.fillStyle = isChina ? '#f4b400' : dark ? '#2a4250' : '#13202b';
    g.strokeStyle = dark ? '#10202a' : '#dfe7e4';
    g.lineWidth = 1.2;
    for (const poly of polys) {
      g.beginPath();
      for (const ring of poly) {
        let prev = null;
        ring.forEach((pt, i) => {
          const [x, y] = px(pt);
          // break segments that wrap the antimeridian
          if (i === 0 || (prev && Math.abs(x - prev) > W / 2)) g.moveTo(x, y); else g.lineTo(x, y);
          prev = x;
        });
      }
      g.fill('evenodd');
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export default function Globe({ height = 520 }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      el.innerHTML = '<p class="faint" style="padding:20px">3D view needs WebGL.</p>';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const R = 1.6;
    const globe = new THREE.Group();
    scene.add(globe);
    globe.add(new THREE.Mesh(new THREE.SphereGeometry(R, 96, 96), new THREE.MeshBasicMaterial({ map: landTexture(dark) })));
    // soft rim
    const rim = new THREE.Mesh(new THREE.SphereGeometry(R * 1.035, 64, 64), new THREE.ShaderMaterial({
      transparent: true, side: THREE.BackSide, depthWrite: false,
      uniforms: { c: { value: new THREE.Color(dark ? '#4fb8ae' : '#0f6e6a') } },
      vertexShader: 'varying vec3 n; void main(){ n = normalize(normalMatrix*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
      fragmentShader: 'uniform vec3 c; varying vec3 n; void main(){ float i = pow(0.75 - dot(n, vec3(0,0,1.0)), 3.0); gl_FragColor = vec4(c, i*0.9);} ',
    }));
    scene.add(rim);

    // Routes: lifted arcs from Guangzhou to each destination, with cargo dots riding them
    const start = ll2v(CAN[0], CAN[1], R);
    const curves = DESTS.map(([lat, lng]) => {
      const end = ll2v(lat, lng, R);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.setLength(R + start.distanceTo(end) * 0.32);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(80)), new THREE.LineBasicMaterial({ color: dark ? '#7aa2ff' : '#2c5fd6', transparent: true, opacity: 0.75 }));
      globe.add(line);
      const pin = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 12), new THREE.MeshBasicMaterial({ color: dark ? '#e8eeeb' : '#2c5fd6' }));
      pin.position.copy(end);
      globe.add(pin);
      return curve;
    });
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 16), new THREE.MeshBasicMaterial({ color: '#c8372d' }));
    hub.position.copy(start);
    globe.add(hub);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.075, 40), new THREE.MeshBasicMaterial({ color: '#c8372d', transparent: true, side: THREE.DoubleSide }));
    ring.position.copy(start.clone().multiplyScalar(1.002));
    ring.lookAt(start.clone().multiplyScalar(2));
    globe.add(ring);
    const dots = curves.map((c, i) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 12), new THREE.MeshBasicMaterial({ color: '#f4b400' }));
      globe.add(m);
      return { m, c, t: (i * 0.137) % 1, v: 0.0016 + (i % 4) * 0.0006 };
    });

    // face Central Asia toward the viewer
    globe.rotation.y = -2.85;
    globe.rotation.x = 0.42;

    let drag = null;
    let spin = reduce ? 0 : 0.0009;
    const down = (e) => { drag = { x: e.clientX, y: e.clientY, ry: globe.rotation.y, rx: globe.rotation.x }; el.setPointerCapture?.(e.pointerId); };
    const move = (e) => {
      if (!drag) return;
      globe.rotation.y = drag.ry + (e.clientX - drag.x) * 0.006;
      globe.rotation.x = Math.max(-1, Math.min(1, drag.rx + (e.clientY - drag.y) * 0.004));
    };
    const up = () => { drag = null; };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = w < 560 ? 7.4 : 6.2;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let raf;
    const tick = () => {
      if (!drag) globe.rotation.y += spin;
      for (const d of dots) {
        if (!reduce) d.t = (d.t + d.v) % 1;
        d.m.position.copy(d.c.getPoint(d.t));
      }
      ring.scale.setScalar(1 + ((performance.now() / 1400) % 1) * 1.6);
      ring.material.opacity = 1 - ((performance.now() / 1400) % 1);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      renderer.dispose();
      el.innerHTML = '';
    };
  }, []);
  return <div ref={ref} style={{ height, width: '100%', cursor: 'grab', touchAction: 'pan-y' }} aria-label="3D globe showing Buy Easy freight routes from Guangzhou to Central Asia, the Middle East and Europe" role="img" />;
}
