# Buy Easy

Buy Easy is the export marketplace and logistics system for **Global Trade**, a Guangzhou trading
company. Buyers in Afghanistan, Pakistan, Iran, the Middle East and Europe buy from registered
Chinese suppliers. Before a buyer pays, a Global Trade support team in the supplier's province
inspects the goods (on site or by live video). After payment the money waits in escrow while the
cartons are QR-labelled, trucked to the Guangzhou storage hall, shelved, and shipped abroad by truck,
rail, air or sea, all visible on a live map. The supplier is paid when the buyer confirms delivery.

The second half of the project is the **Logistics Transit Warehouse Operation and Maintenance
System**: a working transit hub in Jinan. Goods from Shanghai arrive, are checked, get a shelf, are
counted and watched, and leave again for Beijing or another city, with every movement written in a
stock ledger that cannot be edited. See [docs/SRS.md](docs/SRS.md) for the requirements and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design.

![Hub overview](docs/screenshots/01-overview.png)

### The seven warehouse modules

| Module | What it does | Screens |
|---|---|---|
| Users and administrators | Sign-in, seven roles, five warehouse jobs, employee register, audit log | `/admin`, `/transit/people` |
| Goods registration | Products, barcodes, storage class, reorder points, suppliers, customers, carriers | `/transit/goods` |
| Inbound | Announce a truck, check the goods, quarantine damage, propose shelves, put away by scanning | `/transit/inbound`, `/transit/floor` |
| Warehouse inventory | Shelf map, lots, expiry, transfers, quarantine, blind stocktakes, purchasing, reconciliation | `/transit/inventory`, `/transit/purchasing` |
| Outbound | Reserve stock (first expired first out), pick waves, wrong-shelf refusal, packing, labels | `/transit/outbound`, `/transit/floor` |
| Shipment tracking | Dispatch, driver GPS, signed carrier messages, proof of delivery, public tracking page | `/transit/shipments`, `/track` |
| Operational reports | Daily and monthly reports, ABC classes, live dashboard, CSV export, equipment maintenance | `/transit`, `/transit/reports`, `/transit/equipment` |

| Part | What it is |
|---|---|
| `server/` | Node 22 + Express API, Socket.IO live updates, SQLite database, GPS simulator |
| `web/` | React web app (works on PC and phone browsers) |
| `mobile/android-shell/` | Android app (APK) that wraps the web app and adds camera, GPS and microphone |
| `e2e/` | Browser test: 500 packages from Shanghai to Beijing, done through the screens |
| `docs/` | Requirements, architecture, 21 draw.io diagrams, test report, screenshots |

## Run it on your Windows PC

You need **Node.js 22.13 or newer** (it has the built-in SQLite the server uses). Get the
"LTS" installer from nodejs.org, then open **PowerShell** in the unzipped `buy-easy` folder:

```powershell
cd server
npm install
copy .env.example .env      # optional: only needed to change settings
npm run seed                # creates the demo database (export orders and ten weeks of hub history)
cd ..\web
npm install
npm run build               # builds the web app into web\dist
cd ..\server
npm start
```

Open **http://localhost:4000**. The server serves the web app and the API on the same port.

While changing the code, run `npm run dev` in `server` and `npm run dev` in `web` (Vite on
http://localhost:5173 with hot reload; it forwards `/api` to port 4000).

### Demo accounts

Every demo account uses the password **`BuyEasy2027!`**. The sign-in page lists them under
"Try a demo account" while demo sign-in is on.

| Role | Email | What to try |
|---|---|---|
| Buyer (Kabul) | `buyer@buyeasy.local` | Order a product, pay after inspection, follow the shipment |
| Seller | `seller1@buyeasy.local` | Edit products, prices and stock; answer buyers |
| Support (Guangzhou / Hangzhou) | `support.gd@buyeasy.local`, `support.zj@buyeasy.local` | Schedule and record inspections, start a live video check |
| Warehouse | `warehouse@buyeasy.local` | Scan cartons in, shelve them, build and dispatch shipments |
| Driver | `driver@buyeasy.local` | See trips, share live GPS from the phone |
| Boss | `boss@buyeasy.local` | Control tower, live shipments, reports |
| Admin | `admin@buyeasy.local` | People and suppliers, roles, maintenance, audit log |

**Transit hub (Jinan):**

| Job | Email | What to try |
|---|---|---|
| Manager | `hub.manager@buyeasy.local`, `hub.manager2@buyeasy.local` | Everything; approve purchases and stocktakes |
| Inbound clerk | `hub.inbound@buyeasy.local` | Register a truck, check goods in |
| Stock keeper | `hub.inventory@buyeasy.local` | Put away on the phone, count a zone |
| Outbound clerk | `hub.outbound@buyeasy.local`, `hub.outbound2@buyeasy.local` | Reserve, pick, pack, create a shipment |
| Technician | `hub.tech@buyeasy.local` | Service plan and repairs |

The seed also creates more buyers (for example `ahmad@kabul-trading.af`), sellers, support teams for
other provinces, warehouse staff and drivers. Admin → People lists them all.

To start over: `npm run seed` in `server` (it empties every table and recreates the demo data).

### Use it from a phone on the same Wi-Fi

1. Find the PC's address: `ipconfig` → "IPv4 Address", for example `192.168.1.20`.
2. Allow Node.js through Windows Firewall when Windows asks (Private networks).
3. On the phone open `http://192.168.1.20:4000`.

Phone browsers only allow the camera (QR scanning, video inspection) and GPS on **https** pages
or localhost. On plain http over Wi-Fi, use the Android app instead, or put the server behind https
(see Hosting below).

## Android app (APK)

`BuyEasy-debug.apk` is a debug-signed build. To install it:

1. Copy it to the phone and open it. Allow "Install unknown apps" for your file manager when asked.
2. On the sign-in screen tap **Server address** and enter your PC's address, for example
   `http://192.168.1.20:4000`.
3. Sign in. The app asks for camera, microphone and location only when a screen needs them.

To rebuild it after changing the web app (needs JDK 17 and Android SDK build-tools on PATH):

```bash
cd web && CAP_BUILD=1 npx vite build && cd ../mobile/android-shell && ./build.sh
```

The script creates its own debug keystore if none exists.

`web/android/` is the same app as a Capacitor project for Android Studio, if you prefer Gradle:
`cd web && CAP_BUILD=1 npx vite build && npx cap sync android`, then open `web/android` in
Android Studio and press Run. For Google Play you need a release
keystore of your own; never commit it.

## What is real and what needs your own accounts

The app runs fully on localhost with no outside accounts. A few features need keys or hardware
that only you can provide. Put keys in `server/.env` (never in Git).

| Feature | Without keys | To make it real |
|---|---|---|
| Phone sign-in codes | Code is printed in the server window and shown on screen in demo mode | Twilio Verify (`SMS_PROVIDER=twilio`). Twilio's trial is small and sends only to numbers you verify; real use is paid per SMS. Or point `SMS_WEBHOOK_URL` at any SMS gateway you already pay for |
| Email codes | Printed in the server window | Brevo (`EMAIL_PROVIDER=brevo`), whose free plan currently allows about 300 emails a day |
| Google sign-in | The button explains it needs a key and offers a demo sign-in | Create an OAuth "Web application" client at console.cloud.google.com, add your site address, set `GOOGLE_CLIENT_ID` |
| Facebook login | Same as Google | Create an app at developers.facebook.com, set `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` |
| Payments | Sandbox escrow: money moves only inside the database | A licensed payment provider and merchant account in your company's name |
| Live vehicle positions | A simulator moves trucks, trains, planes and ships along real routes (marked "Simulated") | Drivers press **Share my live location** in the app; the map switches to their phone's GPS. Trackers in vehicles can post to the same endpoint |
| Map pictures | Country outlines are built in | Street maps load from OpenStreetMap/CARTO when the device is online. For heavy commercial use, get a tile plan from a map provider |

About "about 1000 free OTP per month": no major SMS provider gives that for free today. Email codes
through Brevo's free plan are the realistic free option; SMS costs money per message everywhere.
Check each provider's current pricing before launch, as these plans change.

Demo-only shortcuts (one-tap sign-in, codes shown on screen) are on while `DEV_AUTH=true`. Set
`DEV_AUTH=false` and `NODE_ENV=production` with a long `JWT_SECRET` before real users join.

## Hosting it for real buyers

The simplest setup is one small Linux or Windows server:

1. Install Node 22, copy the project, run the same steps as above with `NODE_ENV=production`.
2. Keep it running with a service manager (for example `pm2 start npm --name buy-easy -- start`).
3. Put **https** in front: Caddy or Nginx with a free Let's Encrypt certificate and your domain.
   Camera, GPS and Google sign-in all need https.
4. Back up `server/data/buyeasy.db` and `server/uploads/` every day.

SQLite is fine for one company's traffic. If it grows to many offices, the SQL is plain and can
move to PostgreSQL.

## Tests

```bash
cd server && npm test            # 48 tests: rules, use cases, HTTP API, export order flow
```

The browser test needs a running, seeded server and a built web app:

```bash
cd e2e && npm install && npx playwright install chromium
BASE_URL=http://localhost:4000 npm test      # PowerShell: $env:BASE_URL="http://localhost:4000"; npm test
```

It registers 500 packages, shelves, picks, packs, ships and delivers them the way staff would, then
checks that every stock balance still matches the ledger. The same checks run on GitHub for each
push. Results and measurements are in [docs/TESTING.md](docs/TESTING.md).

## Product photos

The 34 demo product photos come from Openverse under Creative Commons licences. Credits are on each
product page and in `server/seed-images/ATTRIBUTION.md`. Replace them with your suppliers' own
photos before going live.
