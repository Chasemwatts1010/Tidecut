# Tidecut iPhone app

An Expo (React Native) app for the Tidecut backend in the parent folder.

**Screens**
1. **Beaches:** a greeting, search (add any US beach by name), your saved beaches in the order you saved them (so the free plan's beach is first) with each one's best dig time, a getting-started checklist for new users, and **Hot right now**.
   - **Map** (its own tab): the backend's featured beaches and the beaches you've added, full screen. Tap a pin, then **Save** or **See forecast**. To add any US beach, tap the coast (an orange pin drops, then **Add beach here**).
   - **Add a beach:** shows the 3 nearest NOAA tide stations with distances, with a warning if the chosen one is more than 15 miles away (tides may be less accurate). It also shows an arrow for the direction the beach faces, estimated from coastline data. Drag the arrow, or use **−5°** and **+5°**, so it points straight out to sea; on iPhone a small map of the spot sits under it. Free users can save 1 beach; Pro, unlimited.
2. **Beach:** the tide station and its distance (with the 15-mile warning), the direction the beach faces with a **Change** button, the best detecting window this week, a 7-day tide and surf chart with the score of each low tide, and every low tide with its score and reasons. Tap a score dot on the chart to jump to that low tide.
3. **Finds:** **Log a find** saves a photo (camera or library), GPS position, date, beach (the nearest one is picked for you), depth, detector reading and notes. **Mark spot** saves your current location in one tap. A map shows past finds (orange) and spots (blue), with the full history below. Open any find to see its photo and details, edit notes, get directions in Apple Maps, or delete it.
4. **Identify a find:** take or choose 1–3 photos, optionally add where it was found, the region (filled in from your saved beach), depth, detector reading and notes, and Claude identifies it. Any **safety alert is shown first, in red**, with a Call 911 button. Then comes the identification and confidence, followed by age, material, value, other possibilities, cleaning advice, a legal note and tips for a better photo. Free users get 3 scans a month. Results are saved on the phone so they're never lost. Open it from the Finds tab, or from any logged find with **Identify this find**, which fills in its photo and details.
5. **Tidecut Pro (paywall):** what Pro adds, the price and free trial from the App Store, **Subscribe**, **Restore purchases**, the renewal terms, and links to the Terms of Use and Privacy Policy. It opens when a free user tries to save a second beach, opens scores for a beach that isn't their free one, or taps **Get unlimited scans**, and from Settings.
6. **Profile** (tab): your name and stats, **Tidecut Pro** status (renewal date, trial, billing problems), **Manage subscription**, **Restore purchases**, your account (guest, or **Sign in with Apple**, **Sign out**, **Delete my account**) and **Community** (your name on shared finds, unblocking).
7. **Settings** (the gear at the top left of every tab): **Storm alerts**, backend address (with a connection test), feet or meters, daylight-only best window, deleting downloaded forecasts, and About.

**Accounts:** there's no sign-in screen. On first launch the app quietly makes a guest account, and everything (finds, saved beaches, the directions you set, scan history, the scan limit and Tidecut Pro) belongs to that account on the server. **Sign in with Apple** in Settings keeps all of it and lets you use it on another iPhone. If that Apple ID already has an account, this phone's guest data is added to it. Before signing in, signing out or switching, the app uploads anything still waiting, so nothing is lost. Signing out or deleting the account clears this phone's copy and starts a new guest. **Delete my account** (Settings) deletes everything on the server and the phone, and explains that an App Store subscription has to be cancelled separately. The sign-in token is kept in the iPhone Keychain.

Sign in with Apple needs the "Sign In with Apple" capability on the app's identifier in Apple Developer (the `expo-apple-authentication` config plugin adds the entitlement to builds) and a development or App Store build. It isn't available in Expo Go or on web, where the app stays a guest.

**Storm alerts (Pro):** when a saved beach's forecast shows surf building well above normal and then calming at a low tide, you get one notification per storm with the best window to go out. Tapping it opens the beach. Turn alerts on or off per beach in Settings. They need a development or App Store build that's linked to an EAS project (run `npx eas-cli@latest init` once; it adds `extra.eas.projectId` to the app config). Expo Go and the web preview can't receive them. For iOS, EAS sets up the push notification key the first time you build.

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
4. In the app's **Settings**, set the backend address to your computer's address on Wi-Fi, e.g. `http://192.168.1.20:8000`, and tap **Test connection**. `localhost` only works in the iOS Simulator. Development builds default to `http://localhost:8000`; release builds default to the hosted server (`https://tidecut-api.onrender.com`). `EXPO_PUBLIC_API_URL` overrides both.

Every native module the app uses except RevenueCat (maps, SVG, storage, network, camera, location, file system) is included in Expo Go. In Expo Go, RevenueCat runs in *Preview API Mode* and only simulates purchases. Real App Store purchases need a development build (see below).

## Tidecut Pro

| | Free | Pro ($39.99/year with a 3-day free trial, or $6.99/month) |
|---|---|---|
| Beach scores and best window | 1 saved beach (the first one you save) | Every beach |
| Saved beaches | 1 | Unlimited |
| Tide chart | Every beach | Every beach |
| Finds log | ✓ | ✓ |
| Find scans | 3 a month | Unlimited |
| Storm alerts | | ✓ |
| Hunters' finds at a beach | How many, and what kinds | Photos, finds and conditions |
| Hot beaches | | ✓ |
| Find values (from scans) and collection worth | Locked teaser | ✓ |
| Share your own finds | ✓ | ✓ |

Code: `src/lib/pro/` (limits in `plan.ts`, RevenueCat in `ProContext.tsx`) and `src/app/paywall.tsx`. The paywall takes the price, period and trial length from the App Store product, so it's correct in every currency. The trial is offered only if Apple says this Apple ID is still eligible for it. The backend checks Pro itself before allowing unlimited scans (see the root README).

### One-time setup

1. **App Store Connect:** create an auto-renewable subscription (for example `tidecut_pro_annual`) in a subscription group, priced at $39.99 for 1 year. Add an **introductory offer**: free, 3 days, for new subscribers. In the **same group**, create a second one (for example `tidecut_pro_monthly`), priced at $6.99 for 1 month, with no introductory offer. Fill in the review screenshot and description.
2. **RevenueCat:** add the iOS app (bundle ID `app.tidecut`) with its App Store Connect in-app purchase key. Then:
   - Create an entitlement with the identifier **`pro`** and attach the product to it.
   - Create an offering, mark it **Current**, and add the yearly product as its **Annual** package and the monthly product as its **Monthly** package. Attach both products to `pro`. If only one package exists, the paywall shows just that plan.
3. **Keys.** The app reads these at build time. For local builds, put them in `app/.env.local`, which git ignores. For EAS builds, put them in the build profile's `env`.
   ```
   EXPO_PUBLIC_REVENUECAT_IOS_KEY=appl_...      # RevenueCat public Apple key (Test Store key in Expo Go)
   ```
   The Privacy Policy and Terms of Use links (paywall, and **Settings → About**) point at the server's `/privacy` and `/terms` pages, at `EXPO_PUBLIC_API_URL`. To host them somewhere else, set `EXPO_PUBLIC_PRIVACY_URL` and `EXPO_PUBLIC_TERMS_URL`.
   The public key is meant to ship in the app. The **secret** key goes only on the backend, as `TIDECUT_REVENUECAT_SECRET_KEY`.
4. **Development build** for real (sandbox) purchases:
   ```bash
   npx eas-cli@latest build --profile development --platform ios
   ```
   Sign in on the phone with a sandbox Apple account (Settings → Developer → Sandbox Apple Account) to test the trial and renewals without being charged.

Without `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, the app runs as the free plan, and the paywall says subscriptions aren't set up in this build. On web and Android the paywall says Pro is sold through the App Store.

## Development

```bash
npm test             # unit tests (best window, tide curve, daylight, offline cache, API errors, finds sync, Pro limits and price wording, adding beaches, facing arrow)
npx tsc --noEmit     # typecheck
npx expo lint        # lint
npx expo start --web # web preview: same screens, but a list replaces the map
```

## Notes

- A beach's tides, best window and chart are shown on the beach's own clock (the server's `timezone` for the beach), labeled with the zone (e.g. "PST") when it differs from the phone's. Helpers are in `src/lib/zone.ts`. Download times and finds use the phone's zone.
- The tide curve is drawn smoothly between NOAA's high and low predictions, the standard way tide charts are drawn.
- Only development builds allow plain `http://` servers on your network (`app.config.js`, from `APP_VARIANT` in `eas.json`). Preview and production builds need HTTPS.
- First launch shows a short intro (`src/app/onboarding.tsx`), one step per page with Back and Skip: a name to greet them with, what they hunt and how long they've detected (all optional, kept on the phone); pick a home beach (the nearest six if they tap "Find beaches near me"); how the score and the tabs work, with a tip picked from their answers; and what Pro adds (skipped for Pro members). It asks for no permissions up front, shows once (`settings.onboarded`), and is skipped for installs that already saved a beach. **Settings → About → Show the intro again** replays it.
- The Beaches tab is one scrolling page: greeting by name, search, a getting-started checklist for new users (save a beach, open its forecast, log a find; hideable), your beaches, then the map to find more.
- **Share cards** (`src/app/share/`, `src/components/ShareCards.tsx`): a find (photo, what it is from the first line of its notes, beach, date, depth, the score that day, "Found with Tidecut") from the share button on a find, and a beach's best window this week from "Share this window" on the beach screen. The card is captured with `react-native-view-shot` at 1020 × 1275 and handed to the iOS share sheet with a line of text. A find card never shows the exact GPS position unless the person turns on "Show exact location" (4 decimals, about 30 ft). Sharing pictures is iPhone-only; the web build shows the card without the button.
- **Find values** (Pro, `src/lib/valuation.ts`, `src/components/FindValue.tsx`): each find's latest scan gives a value range (the scanner now returns `value_low_usd`/`value_high_usd`; older scans' text like "$5-8" is parsed). A find's page shows **Estimated value** (or "Identify this find" to get one), and the Finds tab shows **Your collection could be worth** with how many finds are valued. Free users see locked teasers, and the scan result's Value line is locked.
- **Community finds** (`src/lib/community.ts`, `src/components/CommunityFinds.tsx`, server `tidecut/community.py`): when logging a find, **Share with the Tidecut community** (off by default; the last choice is remembered, and Profile → Community sets the default) shares its photo, title, category, depth, reading and conditions, never the exact spot or notes, with the time rounded to the hour. A beach's page has **Hunters' finds here**: Pro sees finds shared within 3 miles in the last 30 days (tap a photo to enlarge; "…" to report or block); free users see the count, the kinds and a locked preview that opens the paywall. The Beaches tab shows **Hot right now** (Pro) or a teaser. Profile → Community sets the name others see and unblocks hunters. Shared-photo thumbnails load with the sign-in header, so they show on iPhone but not in the web preview.
- **Personal insights** (Pro, `src/app/insights.tsx`, logic in `src/lib/insights.ts`): from the conditions the server records for each find. After 5 finds (marked spots don't count; before that a friendly count-down), it shows a summary like "8 of your 10 finds were at scores of 7+ within 2 hours of low tide" (the highest threshold from 8 down to 5 that covers at least half the finds), time from low tide, finds after big surf, a finds-by-score bar chart (tap a bar for its count) and the top 3 beaches. Each find's screen also shows its "Conditions then". Opened from the Finds tab.
