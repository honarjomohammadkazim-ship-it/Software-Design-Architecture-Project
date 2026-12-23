import { useEffect, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingBag, Package, MessageCircle, Bell, User, ClipboardCheck, ScanLine, Warehouse, Truck, LayoutDashboard, FileBarChart,
  Users, Store, LogOut, Sun, Moon, Route, PackagePlus, PackageSearch, Boxes, Hand, Send, ShoppingCart, UserCog, Wrench, Gauge,
} from 'lucide-react';
import { Logo } from './ui.jsx';
import { useSession, ROLE_LABEL } from '../lib/session.jsx';
import { api, ago } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { JOBS } from '../transit/jobs.js';

const NAV = {
  buyer: [['/market', 'Market', ShoppingBag], ['/orders', 'My orders', Package], ['/messages', 'Messages', MessageCircle], ['/me', 'Account', User]],
  seller: [['/seller', 'My products', Store], ['/orders', 'Orders', Package], ['/messages', 'Buyers', MessageCircle], ['/me', 'Account', User]],
  support: [['/support', 'Inspections', ClipboardCheck], ['/scan', 'Scan cartons', ScanLine], ['/orders', 'Orders', Package], ['/me', 'Account', User]],
  warehouse: [['/warehouse', 'Storage hall', Warehouse], ['/scan', 'Scan cartons', ScanLine], ['/fleet', 'Shipments', Route], ['/reports', 'Reports', FileBarChart], ['/me', 'Account', User]],
  driver: [['/driver', 'My trips', Truck], ['/scan', 'Scan cartons', ScanLine], ['/me', 'Account', User]],
  boss: [['/control', 'Control tower', LayoutDashboard], ['/fleet', 'Live shipments', Route], ['/orders', 'All orders', Package], ['/warehouse', 'Storage hall', Warehouse], ['/support', 'Inspections', ClipboardCheck], ['/reports', 'Reports', FileBarChart], ['/admin', 'People & suppliers', Users], ['/me', 'Account', User]],
  admin: [['/control', 'Control tower', LayoutDashboard], ['/fleet', 'Live shipments', Route], ['/orders', 'All orders', Package], ['/warehouse', 'Storage hall', Warehouse], ['/support', 'Inspections', ClipboardCheck], ['/scan', 'Scan cartons', ScanLine], ['/reports', 'Reports', FileBarChart], ['/admin', 'Administration', Users], ['/me', 'Account', User]],
};
// The Jinan transit hub has its own group of screens
const HUB = [
  ['/transit', 'Hub overview', Gauge], ['/transit/inbound', 'Inbound', PackagePlus], ['/transit/inventory', 'Inventory', Boxes], ['/transit/outbound', 'Outbound', PackageSearch], ['/transit/floor', 'Floor work', Hand],
  ['/transit/shipments', 'Hub shipments', Send], ['/transit/purchasing', 'Purchasing', ShoppingCart], ['/transit/goods', 'Goods & partners', Package], ['/transit/reports', 'Hub reports', FileBarChart], ['/transit/people', 'Employees', UserCog], ['/transit/equipment', 'Equipment', Wrench],
];
const HUB_TABS = [['/transit', 'Overview', Gauge], ['/transit/floor', 'Floor', Hand], HUB[1], HUB[2], HUB[3]];
// phones get at most five tabs
const TABS = {
  buyer: NAV.buyer, seller: NAV.seller, support: NAV.support, driver: NAV.driver,
  warehouse: [NAV.warehouse[0], NAV.warehouse[1], NAV.warehouse[2], NAV.warehouse[4]],
  boss: [NAV.boss[0], NAV.boss[1], NAV.boss[2], NAV.boss[5], NAV.boss[7]],
  admin: [NAV.admin[0], NAV.admin[1], NAV.admin[5], NAV.admin[7], NAV.admin[8]],
};

export function useTheme() {
  const [t, setT] = useState(() => { try { return localStorage.getItem('be.theme') || ''; } catch { return ''; } });
  useEffect(() => {
    if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('be.theme', t); } catch { /* ignore */ }
  }, [t]);
  const isDark = t === 'dark' || (!t && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return [isDark, () => setT(isDark ? 'light' : 'dark')];
}

export default function Shell({ title, actions, children }) {
  const { user, signOut } = useSession();
  const nav = useNavigate();
  const [notes, setNotes] = useState([]);
  const [open, setOpen] = useState(false);
  const [isDark, toggleTheme] = useTheme();
  const items = NAV[user.role] || [];
  const atHub = useLocation().pathname.startsWith('/transit');
  // hub workers see the hub first; the Guangzhou screens stay one click away
  const groups = user.hubJob ? [['Transit hub · Jinan', HUB], ['Export hall · Guangzhou', items]]
    : ['warehouse', 'boss', 'admin'].includes(user.role) ? [['Export · Guangzhou', items], ['Transit hub · Jinan', HUB]] : [[null, items]];
  const tabs = atHub || user.hubJob ? HUB_TABS : TABS[user.role] || items;

  useEffect(() => {
    api('/notifications').then(setNotes).catch(() => {});
    const s = getSocket();
    const on = (n) => setNotes((x) => [n, ...x].slice(0, 60));
    s?.on('notification', on);
    return () => s?.off('notification', on);
  }, []);
  const unread = notes.filter((n) => !n.read_at).length;
  const openNotes = () => {
    setOpen((o) => !o);
    if (unread) api('/notifications/read', { method: 'POST' }).then(() => setNotes((x) => x.map((n) => ({ ...n, read_at: n.read_at || 'now' })))).catch(() => {});
  };

  return (
    <div className="shell">
      <aside className="rail" aria-label="Main navigation">
        <Link to="/" className="brand"><Logo /><div><div className="brand-name">Buy Easy</div><div className="brand-sub">{atHub ? 'Transit hub · Jinan' : 'by Global Trade · Guangzhou'}</div></div></Link>
        {groups.map(([name, links]) => (
          <div key={name || 'main'} className="stack" style={{ gap: 2 }}>
            {name && <div className="rail-group">{name}</div>}
            {links.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/transit'} className="nav-link"><Icon />{label}</NavLink>)}
          </div>
        ))}
        <div className="rail-foot">
          <div className="row" style={{ gap: 10, padding: '6px 8px 10px', flexWrap: 'nowrap' }}>
            <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'var(--teal-soft)', color: 'var(--teal)', display: 'grid', placeItems: 'center', fontWeight: 800 }}>{user.name[0]}</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 650, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.name}</div>
              <div className="faint">{user.hubJob ? JOBS[user.hubJob] : ROLE_LABEL[user.role]}{user.province ? ` · ${user.province.capital}` : ''}</div>
            </div>
          </div>
          <button className="nav-link" style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer' }} onClick={async () => { await signOut(); nav('/'); }}><LogOut />Sign out</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <Link to="/" className="show-sm" aria-label="Home"><Logo size={30} /></Link>
          <div className="title">{title}</div>
          <div className="spacer" />
          {actions}
          <button className="icon-btn" onClick={toggleTheme} aria-label={isDark ? 'Use light theme' : 'Use dark theme'}>{isDark ? <Sun /> : <Moon />}</button>
          <div style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={openNotes} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open}><Bell />{unread > 0 && <span className="dot" />}</button>
            {open && (
              <div className="panel" style={{ position: 'absolute', right: 0, top: 48, width: 'min(380px, calc(100vw - 32px))', maxHeight: 460, overflowY: 'auto', boxShadow: 'var(--shadow)', zIndex: 50 }}>
                <div className="panel-head"><h3>Updates</h3><button className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Close</button></div>
                {notes.length === 0 && <p className="muted panel-pad">Order updates and messages will show here.</p>}
                {notes.map((n) => (
                  <button key={n.id} onClick={() => { setOpen(false); n.link && nav(n.link); }} style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--line-2)', background: n.read_at ? 'none' : 'var(--signal-soft)', padding: '11px 18px', cursor: 'pointer' }}>
                    <div style={{ fontWeight: 620, fontSize: 14 }}>{n.title}</div>
                    {n.body && <div className="small muted">{n.body}</div>}
                    <div className="faint">{n.created_at ? ago(n.created_at) : ''}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>
        <main className="page">{children}</main>
      </div>
      <nav className="tabbar" aria-label="Main navigation">
        {tabs.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/transit'}><Icon />{label.split(' ')[0] === 'My' ? label.split(' ')[1].replace(/^./, (c) => c.toUpperCase()) : label.split(' ')[0]}</NavLink>)}
      </nav>
    </div>
  );
}
