# Web app

React 18 with Vite. `npm run dev` starts it on port 5173 and passes `/api` to the server on port 4000.
`npm run build` writes `dist/`, which the server then serves by itself.

- `src/` export side: catalogue, orders, chat, control desk
- `src/transit/` the Jinan transit hub: shared context, small UI kit, charts and one file per page
- `android/` Capacitor project for the Android app (`npm run build && npx cap sync android`)

See the README in the main folder for accounts and setup.
