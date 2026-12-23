import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useSession, homeOf } from './lib/session.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Market, { Product, Supplier, Checkout } from './pages/Market.jsx';
import Orders, { OrderDetail } from './pages/Orders.jsx';
import Support, { Scan } from './pages/Support.jsx';
import Warehouse, { Fleet, Driver } from './pages/Warehouse.jsx';
import Control, { Reports } from './pages/Control.jsx';
import TransitLayout from './transit/context.jsx';
import Overview from './transit/pages/Overview.jsx';
import Goods from './transit/pages/Goods.jsx';
import Inbound, { Receipt } from './transit/pages/Inbound.jsx';
import Inventory, { Stocktake } from './transit/pages/Inventory.jsx';
import Purchasing from './transit/pages/Purchasing.jsx';
import Outbound, { Delivery } from './transit/pages/Outbound.jsx';
import Shipments, { ShipmentDetail } from './transit/pages/Shipments.jsx';
import Floor from './transit/pages/Floor.jsx';
import HubReports from './transit/pages/Reports.jsx';
import { People, Equipment } from './transit/pages/People.jsx';
import Labels from './transit/pages/Labels.jsx';
import Track from './transit/pages/Track.jsx';
import './transit/transit.css';
import Admin, { Seller, Messages, Account } from './pages/Admin.jsx';

function Guard({ roles, children }) {
  const { user } = useSession();
  const loc = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to={homeOf(user)} replace />;
  return children;
}

import { isNative as isApp } from './lib/api.js';

export default function App() {
  const { user } = useSession();
  return (
    <Routes>
      <Route path="/" element={isApp() ? <Navigate to={user ? homeOf(user) : '/login'} replace /> : <Landing />} />
      <Route path="/login" element={user ? <Navigate to={homeOf(user)} replace /> : <Login />} />
      <Route path="/track" element={<Track />} />
      <Route path="/track/:no" element={<Track />} />
      <Route path="/transit" element={<Guard roles={['warehouse', 'admin', 'boss']}><TransitLayout /></Guard>}>
        <Route index element={<Overview />} />
        <Route path="goods" element={<Goods />} />
        <Route path="inbound" element={<Inbound />} />
        <Route path="inbound/:id" element={<Receipt />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="stocktakes/:id" element={<Stocktake />} />
        <Route path="purchasing" element={<Purchasing />} />
        <Route path="outbound" element={<Outbound />} />
        <Route path="outbound/:id" element={<Delivery />} />
        <Route path="shipments" element={<Shipments />} />
        <Route path="shipments/:id" element={<ShipmentDetail />} />
        <Route path="floor" element={<Floor />} />
        <Route path="reports" element={<HubReports />} />
        <Route path="people" element={<People />} />
        <Route path="equipment" element={<Equipment />} />
        <Route path="labels" element={<Labels />} />
      </Route>
      <Route path="/market" element={<Guard><Market /></Guard>} />
      <Route path="/product/:id" element={<Guard><Product /></Guard>} />
      <Route path="/supplier/:id" element={<Guard><Supplier /></Guard>} />
      <Route path="/checkout" element={<Guard roles={['buyer', 'admin']}><Checkout /></Guard>} />
      <Route path="/orders" element={<Guard><Orders /></Guard>} />
      <Route path="/orders/:id" element={<Guard><OrderDetail /></Guard>} />
      <Route path="/messages" element={<Guard><Messages /></Guard>} />
      <Route path="/messages/:id" element={<Guard><Messages /></Guard>} />
      <Route path="/support" element={<Guard roles={['support', 'admin', 'boss']}><Support /></Guard>} />
      <Route path="/scan" element={<Guard roles={['support', 'warehouse', 'driver', 'admin']}><Scan /></Guard>} />
      <Route path="/warehouse" element={<Guard roles={['warehouse', 'admin', 'boss']}><Warehouse /></Guard>} />
      <Route path="/fleet" element={<Guard roles={['warehouse', 'admin', 'boss']}><Fleet /></Guard>} />
      <Route path="/driver" element={<Guard roles={['driver', 'admin']}><Driver /></Guard>} />
      <Route path="/control" element={<Guard roles={['boss', 'admin']}><Control /></Guard>} />
      <Route path="/reports" element={<Guard roles={['boss', 'admin', 'warehouse']}><Reports /></Guard>} />
      <Route path="/admin" element={<Guard roles={['admin', 'boss']}><Admin /></Guard>} />
      <Route path="/seller" element={<Guard roles={['seller']}><Seller /></Guard>} />
      <Route path="/me" element={<Guard><Account /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
