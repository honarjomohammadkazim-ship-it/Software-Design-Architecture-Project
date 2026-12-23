# Buy Easy: Software Requirements Specification

Version 2.0, December 2026. System: Buy Easy, the export marketplace and logistics transit warehouse
system of Global Trade (Guangzhou).

## 1. Purpose and scope

Global Trade buys goods from registered Chinese companies for buyers in Afghanistan, Pakistan, Iran,
the Middle East and Europe. Buy Easy lets those buyers order online and lets Global Trade check the
goods, hold the payment safely, store the goods in its Guangzhou storage hall and ship them abroad,
with everyone seeing where the goods are at every step.

In scope: web app, Android app, server API, database, live map tracking, QR carton handling,
inspection workflow, escrow payments (sandbox), reports and maintenance tools.
Out of scope for this version: a live payment gateway, customs brokerage filings, and accounting
exports beyond CSV.

## 2. Users and roles

| Role | Who | Main goals |
|---|---|---|
| Buyer | Importers abroad | Find goods, order, see the inspection, pay safely, track delivery |
| Seller | Registered Chinese supplier | List products and price tiers, keep stock right, talk to buyers |
| Support | Global Trade team in a province capital | Inspect goods at the factory or by live video before payment, collect cartons |
| Warehouse | Guangzhou storage hall staff | Receive cartons by QR scan, shelve them, plan and dispatch shipments |
| Driver | Truck driver (or vehicle tracker) | See trips, scan cartons, share live GPS |
| Boss | Owner of Global Trade | See the whole business live: orders, money in escrow, vehicles, reports |
| Admin | System administrator | Manage users, suppliers and roles; run maintenance; read the audit log |

## 3. Functional requirements by course module

Each requirement names the screen (web route) and the server endpoint that implements it.

### 3.1 User management
| ID | Requirement | Where |
|---|---|---|
| UM-1 | Register as buyer or supplier with name, email or phone, password | `/login` (New account) · `POST /auth/register` |
| UM-2 | Sign in with password, a one-time code by SMS or email, Google, or Facebook | `/login` · `POST /auth/login`, `/auth/otp/request`, `/auth/otp/verify`, `/auth/google`, `/auth/facebook` |
| UM-3 | Stay signed in with short access tokens and rotating refresh tokens; sign out everywhere | `POST /auth/refresh`, `/auth/logout` |
| UM-4 | Seven roles; every endpoint checks the role; support staff only see their own province | `requireRole` in `server/src/auth.js` |
| UM-5 | Admin creates staff accounts, changes roles, disables users, verifies suppliers | `/admin` · `POST /admin/users`, `PATCH /admin/users/:id`, `PATCH /admin/companies/:id` |
| UM-6 | Users edit their own profile and language-neutral contact details | `/me` · `PATCH /me` |

### 3.2 Goods management
| ID | Requirement | Where |
|---|---|---|
| GM-1 | Product catalogue with categories, photos, unit, minimum order, carton size and weight, HS code | `/market`, `/product/:id` · `GET /products` |
| GM-2 | Quantity price tiers; the price updates as the buyer changes quantity | `/product/:id` |
| GM-3 | Sellers add and edit products, prices, stock and photos | `/seller` · `POST/PATCH /seller/products` |
| GM-4 | Supplier profile with province, verification and inspection history | `/supplier/:id` · `GET /companies/:id` |
| GM-5 | Search, category filter and sort | `/market` |

### 3.3 Inbound (supplier to Guangzhou hall)
| ID | Requirement | Where |
|---|---|---|
| IN-1 | Every order needs an inspection by the support team of the supplier's province before payment | `/support` · `POST /inspections/:id/schedule`, `/complete` |
| IN-2 | Inspection on site or by live video call with the buyer watching; at least one photo is required to pass | `VideoCall.jsx` (WebRTC over Socket.IO) · `POST /inspections/:id/media` |
| IN-3 | Payment is accepted only after a passed inspection and is held in escrow | `POST /orders/:id/pay` |
| IN-4 | One QR label per carton is printed after payment | `GET /orders/:id/labels` |
| IN-5 | Scanning cartons at the factory starts the truck to Guangzhou with a live route | `/scan` · `POST /scan` (action collect) |
| IN-6 | Cartons cannot be received before the truck arrives; receiving scans record time and place | `POST /scan` (action inbound) |

### 3.4 Inventory (Guangzhou storage hall)
| ID | Requirement | Where |
|---|---|---|
| INV-1 | Storage hall map of zones and bins with fill level | `/warehouse` · `GET /warehouse` |
| INV-2 | Receiving a carton assigns it a bin in the right zone, so put-away happens in the same scan | `/scan` · `POST /scan` (action inbound) |
| INV-3 | Look up any carton by its QR code to see order, bin and full scan history | `GET /scan/:code` |

### 3.5 Outbound (Guangzhou to the buyer's country)
| ID | Requirement | Where |
|---|---|---|
| OUT-1 | Group stored orders into a shipment by truck, rail, air or sea with a quote per mode | `/warehouse` · `POST /quote`, `POST /shipments` |
| OUT-2 | Dispatch is refused until every carton is scanned as loaded | `POST /scan` (action load) · `POST /shipments/:id/dispatch` |
| OUT-3 | Shipments move through transit, customs, out for delivery, delivered | `POST /shipments/:id/advance` |
| OUT-4 | Delivery scan, then the buyer confirms delivery and escrow is released to the supplier | `POST /scan` (action deliver) · `POST /orders/:id/confirm-delivery` |

### 3.6 Shipment tracking
| ID | Requirement | Where |
|---|---|---|
| TR-1 | Live map of every moving vehicle with planned route, travelled trail and checkpoints | `/fleet`, `/control`, `/orders/:id` · Socket.IO `position` |
| TR-2 | Drivers share real phone GPS; without it a simulator moves vehicles and the map says "Simulated" | `/driver` · `POST /driver/shipments/:id/position` |
| TR-3 | Every status change is pushed live and notified to the people involved | `flow.js` · Socket.IO `notification` |
| TR-4 | 3D globe of Global Trade's routes from Guangzhou | `/` (landing) · `Globe.jsx` |

### 3.7 Reports and maintenance
| ID | Requirement | Where |
|---|---|---|
| RM-1 | Control tower: order value, escrow held, fees, inspection pass rate, pipeline, live map | `/control` · `GET /dashboard` |
| RM-2 | Reports by period: orders, revenue, destinations, transport modes, storage use; CSV export | `/reports` · `GET /reports`, `/reports/export.csv` |
| RM-3 | Audit log of every sensitive action (who, what, when) | `/admin` · `GET /admin/audit` |
| RM-4 | System health and maintenance: prune old GPS points, reset demo data | `/admin` · `GET /admin/system`, `POST /admin/maintenance/*` |

### 3.8 Transit warehouse (Jinan hub)

All routes below start with `/api/transit`. Who may do what is defined in
`server/src/transit/domain/access.js`.

| ID | Requirement | Where |
|---|---|---|
| TW-U1 | An employee register holds number, job, shift, licence and status; a person who leaves loses the login | `/transit/people` · `/employees` |
| TW-U2 | Five warehouse jobs decide which actions a login may take | `can()` in `domain/access.js` |
| TW-G1 | Register products with SKU, barcode, storage class, weight, volume, expiry rule and reorder point | `/transit/goods` · `/goods` |
| TW-G2 | Register suppliers, customers and carriers | `/transit/goods` (Partners) · `/partners` |
| TW-I1 | Announce a truck with its products before it arrives, for stock or for a final city | `/transit/inbound` · `POST /receipts` |
| TW-I2 | Record arrival, then count and check each line; damaged goods go to quarantine with a reason | `POST /receipts/:id/arrive`, `/lines/:lineId/check` |
| TW-I3 | Propose shelves by storage class, free space, same product and weight | `domain/strategies.js` |
| TW-I4 | Confirm put-away by scanning the shelf label; another shelf is accepted only when suitable | `/transit/floor` · `POST /putaway/:id/confirm` |
| TW-S1 | Show stock by product, lot and shelf, with reserved, quarantined and passing-through units | `/transit/inventory` · `/stock`, `/map` |
| TW-S2 | Every change of stock writes a ledger row that cannot be edited or deleted | `services/inventory.js`, database triggers |
| TW-S3 | Transfers, manager-only adjustments, quarantine decisions | `/stock/transfer`, `/adjust`, `/quarantine` |
| TW-S4 | Blind stocktakes; the person who counted cannot approve | `/stocktakes` |
| TW-S5 | Compare stock, ledger and reservations on request | `GET /reconcile` |
| TW-S6 | Low stock becomes a replenishment request, then a purchase order that a manager approves; partial receipts keep it open | `/transit/purchasing` |
| TW-O1 | Reserve a delivery completely or not at all, first expired first out (or first in first out) | `POST /outbound/allocate` |
| TW-O2 | Pick in walking order; scanning the wrong shelf is refused | `/transit/floor` · `POST /picks/:id/confirm` |
| TW-O3 | Pack only the picked quantity; print one label per package | `POST /outbound/:id/pack` |
| TW-O4 | Goods passing through can only leave with their own onward delivery | `POST /receipts/:id/onward` |
| TW-T1 | Create a shipment with carrier, truck and driver; dispatch takes the goods out of stock | `POST /shipments`, `/dispatch` |
| TW-T2 | Accept positions from warehouse staff, the driver's phone and signed carrier messages | `/shipments/:id/position`, `/webhooks/carrier/:code` |
| TW-T3 | Close a shipment with the receiver's name and an optional photo | `POST /shipments/:id/deliver` |
| TW-T4 | Public tracking by number, without names | `/track` · `GET /track/:trackingNo` |
| TW-R1 | Daily and monthly reports with the previous period, ABC classes, destinations and work by employee | `/transit/reports` · `/reports/:kind` |
| TW-R2 | Live overview with waiting work and alerts | `/transit` · `/dashboard`, `/stream` |
| TW-R3 | CSV export of stock, ledger, receipts, deliveries and shipments | `/export/:type` |
| TW-M1 | Equipment register, service plan and repair work orders | `/transit/equipment` |

## 4. Non-functional requirements

| ID | Requirement |
|---|---|
| NF-1 Security | Passwords hashed with bcrypt; JWT access tokens expire; refresh tokens rotate and are stored hashed; one-time codes are hashed, expire in 5 minutes and lock after repeated wrong tries; inputs validated with zod; role checks on every endpoint |
| NF-2 Money safety | Buyer money is never released before delivery is confirmed; refunds come from escrow; every payment row is kept |
| NF-3 Goods safety | Each carton has a unique QR code with a check digit; every scan records who, where and when; steps cannot be skipped |
| NF-4 Usability | Works on phone and PC, light and dark theme, keyboard focus visible, reduced-motion respected |
| NF-5 Low bandwidth | Maps keep country outlines when tiles fail; product photos are small (about 2 to 8 KB each) |
| NF-6 Portability | Runs on Windows, macOS or Linux with only Node 22; no database server to install |
| NF-8 Consistency | A use case is one transaction: it finishes completely or changes nothing, and events are sent only after the commit |
| NF-9 Abuse | Sign-in, public tracking and carrier messages have request limits per address |
| NF-7 Privacy | No secrets in the source; keys only in `server/.env` |

## 5. Constraints and assumptions

Real SMS, Google, Facebook and payment services need Global Trade's own accounts and keys. Real
vehicle positions need drivers' phones or trackers. Without them the system runs in demo mode with
clearly labelled simulated data.
