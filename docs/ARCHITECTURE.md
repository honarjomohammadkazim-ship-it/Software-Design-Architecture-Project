# Buy Easy: Architecture and design

The diagrams were drawn in draw.io. Each PNG in `docs/diagrams/` has its editable `.drawio` file next to it.

## Technology

| Layer | Choice | Why |
|---|---|---|
| Server | Node 22, Express 4 | One language across the stack; runs on any Windows PC |
| Database | SQLite via built-in `node:sqlite`, SQL migrations (001 export, 002 transit hub) | No database server to install; one file to back up |
| Live updates | Socket.IO rooms per order, shipment and role | Map positions and status changes arrive without refreshing |
| Auth | bcrypt passwords, JWT access + rotating refresh tokens, hashed one-time codes, Google ID tokens, Facebook tokens | Works with or without outside providers |
| Validation | zod schemas on every write | Bad input is refused with a clear message |
| Web | React 18, React Router, Vite | Fast build, one app for PC and phone |
| Maps | Leaflet with OpenStreetMap/CARTO tiles over built-in country outlines | Still shows a map when tiles fail |
| 3D | three.js globe | Shows Global Trade's routes from Guangzhou on the landing page |
| Live hub events | Server-Sent Events | One-way stream for the overview and the floor screens, filtered by job |
| QR | `qrcode` (labels) and `html5-qrcode` (camera scanning) | Every carton is traceable |
| Video | WebRTC signalled over Socket.IO | Live video inspection without a paid video service |
| Android | WebView shell built with aapt2, javac, d8/dx, apksigner | Bundles the web app and adds camera, mic and GPS permissions |

## Rules the code keeps

1. `services/inventory.js` has the only function that changes stock (`post`), and it always writes the ledger row in the same transaction.
2. A status never changes without asking the state machine first.
3. A use case is one transaction. Its events are held back and sent only after the commit.
4. Decision rules (which lot, which shelf, which walking order) are pure functions and are tested without a database.
5. The warehouse day is Beijing time (UTC+8); times are stored in UTC.

## 1. System architecture

One Node.js process serves the web app, the REST API, the live streams and the database. The transit module has its own layers and touches the export part in three places: the database helpers, the audit log and the notifications.

![System architecture](diagrams/01-architecture.png)

## 2. System context

Who and what talks to the system.

![System context](diagrams/19-context.png)

## 3. Modules

The seven modules of the brief and the services behind them.

![Modules](diagrams/02-modules.png)

## 4. Components

Files and their dependencies. Arrows point one way: routes, services, domain, database.

![Components](diagrams/11-component.png)

## 5. Path of one request

Validation, permission, one use case, one transaction, then events.

![Path of one request](diagrams/20-request-path.png)

## 6. Use cases

Jobs and what each may do.

![Use cases](diagrams/03-use-case.png)

## 7. Domain classes

The main business objects of the warehouse.

![Domain classes](diagrams/07-class-domain.png)

## 8. Patterns

State machine, strategy, observer, unit of work and adapter as they appear in the code.

![Patterns](diagrams/08-class-patterns.png)

## 9. Activity: 500 packages

The example of the brief from gate to delivery.

![Activity: 500 packages](diagrams/09-activity-500-packages.png)

## 10. Activity: stocktake

Blind count, review by a second person, posting of the difference.

![Activity: stocktake](diagrams/10-activity-stocktake.png)

## 11. Sequence: check in

What happens when one receipt line is checked.

![Sequence: check in](diagrams/04-sequence-inbound.png)

## 12. Sequence: outbound

Reservation, pick, pack and dispatch.

![Sequence: outbound](diagrams/05-sequence-outbound.png)

## 13. Sequence: carrier message

Signature, age and duplicate checks.

![Sequence: carrier message](diagrams/06-sequence-webhook.png)

## 14. State machines

Defined in `domain/machines.js`; every other jump gives 409.

![State machines](diagrams/16-state-machines.png)

## 15. Database overview

25 tables of the hub (prefix `tw_`), created by `migrations/002_transit_warehouse.sql`.

![Database overview](diagrams/12-er-overview.png)

## 16. Database: goods and inbound



![Database: goods and inbound](diagrams/13-er-inbound.png)

## 17. Database: inventory

`tw_stock` is the current balance; `tw_stock_ledger` is the history it must equal.

![Database: inventory](diagrams/14-er-inventory.png)

## 18. Database: outbound and shipments



![Database: outbound and shipments](diagrams/15-er-outbound.png)

## 19. Deployment

One office server is enough for one company.

![Deployment](diagrams/17-deployment.png)

## 20. Floor plan

117 locations: 114 shelves in five zones, plus receiving, quarantine and packing.

![Floor plan](diagrams/18-floor-plan.png)

## 21. Order of work

How the module was built, layer by layer.

![Order of work](diagrams/21-order-of-work.png)

## Export order flow

The export side keeps its own state machine in `server/src/flow.js`: placed, inspection, paid (escrow), collected, storage hall, dispatched, in transit, customs, out for delivery, delivered. An order cannot be paid before a passed inspection, and the supplier is paid only after the buyer confirms delivery. Its 28 tables are in `migrations/001_init.sql`.

## Security and safety notes

- Every API route checks the signed-in user's role; support staff only see orders from their province.
- Payment is only accepted after a passed inspection; money is released only after delivery is confirmed.
- Each carton QR code (`BEU-<order>-<carton>-<check>`) is unique and every scan records who, where and when.
- Sensitive actions are written to `audit_logs`.
- No keys are in the source. `server/.env.example` lists every setting; the real `.env` is ignored by Git.
- Warehouse jobs are checked on every transit route; the export role alone does not give access to hub actions.
- Carrier messages carry an HMAC-SHA256 signature over the time and the exact body. Messages older than 5 minutes are refused and an event number is stored once. A carrier cannot report a delivery; that needs the receiver's name.
- The stock ledger refuses updates and deletes in the database itself.
- Sign-in, public tracking and carrier messages are limited per address.
