# Tidecut iPhone app

An Expo (React Native) app for the Tidecut backend in the parent folder.

**Screens**
1. **Beaches:** a map of every beach your backend tracks. Tap a pin, then **Save**; saved beaches are listed below the map.
2. **Beach:** the best detecting window this week, a 7-day tide and surf chart with the score of each low tide, and every low tide with its score and reasons. Tap a score dot on the chart to jump to that low tide.
3. **Settings:** backend address (with a connection test), feet or meters, whether the best window must be in daylight, and a button to delete downloaded forecasts.

**Offline:** each beach's last forecast and the beach list are saved on the phone. When you open a beach, the saved copy shows right away while a new one downloads. If the download fails, a yellow bar says you're offline and how old the forecast is. Low tides that have already passed are hidden. Every data screen shows when the data was downloaded and how fresh the backend's forecast was.

## Run it on your iPhone

1. Start the backend so your phone can reach it (from the repo root):
   ```bash
   .venv/bin/uvicorn tidecut.api:create_app --factory --host 0.0.0.0 --port 8000
   ```
2. Start the app:
   ```bash
   cd app
   npm install
   npx expo start
   ```
3. Install **Expo Go** from the App Store, then scan the QR code with the iPhone camera.
4. In the app's **Settings**, set the backend address to your computer's address on Wi-Fi, e.g. `http://192.168.1.20:8000`, and tap **Test connection**. `localhost` only works in the iOS Simulator.

Every native module the app uses (maps, SVG, storage, network) is included in Expo Go, so you don't need a custom build to try it.

## Development

```bash
npm test             # unit tests (best window, tide curve, daylight, offline cache, API errors)
npx tsc --noEmit     # typecheck
npx expo lint        # lint
npx expo start --web # web preview: same screens, but a list replaces the map
```

## Notes

- Times are shown in the phone's time zone.
- The tide curve is drawn smoothly between NOAA's high and low predictions, the standard way tide charts are drawn.
- `app.json` allows plain `http://` so the app can reach a backend on your own network. Use `https://` once the backend is hosted publicly, and then remove `NSAllowsArbitraryLoads`.
