# Tidecut iPhone app

An Expo (React Native) app for the Tidecut backend in the parent folder.

**Screens**
1. **Beaches:** a map of every beach your backend tracks. Tap a pin, then **Save**; saved beaches are listed below the map.
2. **Beach:** the best detecting window this week, a 7-day tide and surf chart with the score of each low tide, and every low tide with its score and reasons. Tap a score dot on the chart to jump to that low tide.
3. **Finds:** **Log a find** saves a photo (camera or library), GPS position, date, beach (the nearest one is picked for you), depth, detector reading and notes. **Mark spot** saves your current location in one tap. A map shows past finds (orange) and spots (blue), with the full history below. Open any find to see its photo and details, edit notes, get directions in Apple Maps, or delete it.
4. **Identify a find:** take or choose 1–3 photos, optionally add where it was found, the region (filled in from your saved beach), depth, detector reading and notes, and Claude identifies it. Any **safety alert is shown first, in red**, with a Call 911 button. Then comes the identification and confidence, followed by age, material, value, other possibilities, cleaning advice, a legal note and tips for a better photo. Free users get 3 scans a month. Results are saved on the phone so they're never lost. Open it from the Finds tab, or from any logged find with **Identify this find**, which fills in its photo and details.
5. **Settings:** backend address (with a connection test), feet or meters, whether the best window must be in daylight, and a button to delete downloaded forecasts.

**Finds work without signal:** everything is saved on the phone first. Photos are shrunk to 1600 px and copied into the app's own storage. Uploads happen in the background on launch, after each save, when signal returns and when the app comes back to the foreground. A bar shows how many are waiting, and you can tap it to retry. Each find shows whether it has been uploaded.

**Offline forecasts:** each beach's last forecast and the beach list are saved on the phone. When you open a beach, the saved copy shows right away while a new one downloads. If the download fails, a yellow bar says you're offline and how old the forecast is. Low tides that have already passed are hidden. Every data screen shows when the data was downloaded and how fresh the backend's forecast was.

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

Every native module the app uses (maps, SVG, storage, network, camera, location, file system) is included in Expo Go, so you don't need a custom build to try it.

## Development

```bash
npm test             # unit tests (best window, tide curve, daylight, offline cache, API errors, finds sync)
npx tsc --noEmit     # typecheck
npx expo lint        # lint
npx expo start --web # web preview: same screens, but a list replaces the map
```

## Notes

- Times are shown in the phone's time zone.
- The tide curve is drawn smoothly between NOAA's high and low predictions, the standard way tide charts are drawn.
- `app.json` allows plain `http://` so the app can reach a backend on your own network. Use `https://` once the backend is hosted publicly, and then remove `NSAllowsArbitraryLoads`.
