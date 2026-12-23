# Buy Easy: Testing report

Date: 23 December 2026 · Node 22.23 · Linux (also runs on Windows)

## 1. How to run

```bash
cd server
npm test
```

The tests start the real Express server on a free port with a fresh, temporary SQLite database
seeded with the demo data, then call the HTTP API the same way the app does. Nothing touches
your own `data/buyeasy.db`.

The browser test lives in `e2e/` (see the README).

## 2. Summary

| Suite | File | Tests | Result |
|---|---|---|---|
| Rules (pure functions) | `transit.rules.test.js` | 11 | Pass |
| Warehouse use cases | `transit.services.test.js` | 17 | Pass |
| Transit HTTP API | `transit.api.test.js` | 9 | Pass |
| Export order flow | `flow.test.js` | 11 | Pass |
| Browser test, 500 packages | `e2e/500-packages.mjs` | 14 steps | Pass |

48 server tests run in about 9 seconds. Coverage of the code that runs inside the test process:
91.3 % of lines, 82.4 % of branches. The HTTP tests start the server as a separate process, so they
are not counted in that figure.

One test runs 300 random warehouse operations and checks after them that stock, ledger and
reservations are equal. Another replays the assignment's example, 500 packages from Shanghai to
Beijing, through the services.

### Response time

200 requests per endpoint against the demo database on a 4-core Linux container, milliseconds
(median / 95th percentile):

| Endpoint | 1 client | 20 clients |
|---|---|---|
| Public tracking | 0.5 / 0.7 | 5.8 / 14.7 |
| Receipt list | 1.1 / 1.6 | 15.8 / 32 |
| Stock by shelf | 1.3 / 1.6 | 17.3 / 35.7 |
| Dashboard | 4.3 / 5.7 | 49.9 / 212.3 |
| Monthly report | 5.2 / 5.5 | 86.2 / 175.4 |
| Shipment list | 5.5 / 7.5 | 65.2 / 279.3 |

## 3. Export order flow

These 11 tests follow one export order from sign-in to arrival at customs. Each step depends on
the one before, so together they cover the whole state machine.

| # | Test | Modules | What it proves | Result |
|---|---|---|---|---|
| 1 | Rejects a wrong password and unknown roles | User mgmt | Bad password gives 401; a buyer is refused (403) on a staff-only endpoint | Pass |
| 2 | Phone OTP sign-in creates a buyer account | User mgmt | 6-digit code issued, wrong code refused (400), right code signs in a new buyer | Pass |
| 3 | Enforces minimum order quantity | Goods | Order below the supplier's minimum is rejected (400) | Pass |
| 4 | Buyer places an order from a Guangdong supplier | Goods, Inbound | Order created (201) with status "placed" | Pass |
| 5 | Only the supplier province team can inspect, and paying before inspection fails | Inbound, security | Guangdong team sees the inspection, Zhejiang team does not; paying early gets 409 | Pass |
| 6 | Inspection: schedule, require a photo, then pass | Inbound | Passing without a photo is refused (400); after a photo upload it passes | Pass |
| 7 | Payment goes to escrow and prints one QR label per carton | Inbound, money | Order becomes "paid", payment is "held in escrow", carton QR labels exist | Pass |
| 8 | Collect scan at the factory starts the truck to Guangzhou | Inbound, tracking | Wrong role refused (403); collect scans move the order to the Guangzhou truck (domestic leg) | Pass |
| 9 | Cartons cannot be received before the truck arrives; then are shelved | Inventory | Early receive refused (409); after arrival each carton gets a bin like A-03-2 | Pass |
| 10 | Outbound: plan, refuse dispatch until loaded, load, dispatch, arrive at customs | Outbound, tracking | Dispatch refused (409) until cartons are loaded; route events recorded; cancelling at customs refused | Pass |
| 11 | Reports and CSV export work for the boss | Reports | Daily report covers 28+ days; CSV export has the expected columns | Pass |

Run output:

```
✔ rejects a wrong password and unknown roles
✔ phone OTP sign-in creates a buyer account
✔ enforces minimum order quantity
✔ buyer places an order from a Guangdong supplier
✔ only the supplier province team can inspect, and paying before inspection fails
✔ inspection: schedule, require a photo, then pass
✔ payment goes to escrow and prints one QR label per carton
✔ collect scan at the factory starts the truck to Guangzhou
✔ cartons cannot be received before the truck arrives; then are shelved
✔ outbound: plan, refuse dispatch until loaded, load, dispatch, arrive at customs
✔ reports and CSV export work for the boss
ℹ tests 11  ℹ pass 11  ℹ fail 0
```

## 4. Manual and visual checks

Every role's main screen was opened in a real Chromium browser at desktop (1440 px) and phone
(390 px) width with the seeded data, checking for console errors and layout problems. Screenshots
are in `docs/screenshots/`. No page errors were reported.

| Area | Check | Result |
|---|---|---|
| Landing | 3D globe renders | Pass |
| Market | 34 products with photos, filters, sort, phone layout | Pass |
| Product | Price tiers, quantity total, photo credit | Pass |
| Orders | Progress bar per order, live map on order page | Pass |
| Control tower | Totals, pipeline, live map, latest updates | Pass |
| Live shipments | All vehicles, routes and trails fit on the map | Pass (after fix, see below) |
| Storage hall, Inspections, Driver, Reports, Admin, Seller | Load with data, no errors | Pass |
| Android APK | Signature verified with apksigner. Not run on a phone or emulator here | Needs a check on a real phone |

## 5. Defects found and fixed during testing

| Defect | Fix |
|---|---|
| Live map stayed zoomed on Guangzhou when the map was measured before layout | Map refits once data arrives and again after layout settles |
| Maps were blank when tile servers were unreachable | Built-in country outlines drawn under the tiles |
| Train names did not match their destinations | Train names no longer include a destination |
| Product photo did not fill its frame | Image now covers its frame |

## 6. Not covered by automated tests

Real SMS, Google and Facebook sign-in, and real payments need the company's own accounts, so they
were tested only in demo mode. Live video inspection (WebRTC) and phone GPS need two real devices;
they were checked to start and ask for permissions, not across two phones.
