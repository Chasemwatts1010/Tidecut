# Tidecut backend

> The iPhone app is in [`app/`](app/README.md). To host the backend, see [DEPLOY.md](DEPLOY.md) (Render, Postgres, Cloudflare R2).

A small service that collects beach conditions for metal detecting. For each beach it collects:

- **High/low tide predictions** from NOAA Tides & Currents (from yesterday through the next 7 days)
- **Hourly waves**: height, direction and period from the Open-Meteo Marine API (the past 3 days plus 8 days ahead)
- **Hourly weather**: rain chance, wind speed/direction/gusts and WMO weather code, plus daily sunrise/sunset, from the Open-Meteo forecast API

It refreshes on a timer (every 3 hours by default; on Render, a cron job does it), saves everything in Postgres (or SQLite locally) and serves it as JSON. All times are UTC.

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn tidecut.api:create_app --factory --port 8000
```

A refresh runs as soon as the server starts and then repeats every `TIDECUT_REFRESH_HOURS` hours. To refresh once without the server (e.g. from cron):

```bash
.venv/bin/python -m tidecut.jobs
```

It exits with status 1 only if every source failed for every beach.

## Beaches

There are two kinds of beach:

- **Featured beaches** come from `beaches.json`. They are listed by `GET /beaches` and are always kept up to date.
- **User beaches** are added in the app, anywhere in the US (see [Adding any US beach](#adding-any-us-beach)).

To add a featured beach, edit `beaches.json`:

```json
{"id": "palm-beach-fl", "name": "Palm Beach, FL", "latitude": 26.7056, "longitude": -80.0364,
 "noaa_station": "8722670", "facing": "E"}
```

- `facing` is the direction the beach faces, looking out to sea. Use degrees (`90`) or a compass point (`"E"`, `"SSW"`).
- `id` is optional; if it's left out, one is made from the name.
- Find station IDs at https://tidesandcurrents.noaa.gov/map/. You need a station that has tide *predictions*.
- If wave data comes back empty, the coordinates are probably on land. Move them a little offshore.

## Endpoints

| Method | Path | What it returns |
|---|---|---|
| GET | `/beaches` | The featured beaches, each with its tide station and the status of each data source |
| GET | `/beaches/{id}?hours_back=72&hours_ahead=168&facing=` | Tides, sunrise/sunset, hourly waves and hourly weather for that window |
| GET | `/beaches/{id}/scores?facing=` | A 1–10 detecting score with plain-English reasons for every low tide in the next 7 days |
| GET | `/geocode?q=` | Search US places and beaches by name |
| GET | `/beaches/lookup?lat=&lon=` | Preview adding a beach there: the 3 nearest NOAA tide stations with distances, the estimated facing, any beach already added close by |
| POST | `/beaches` | Add a beach (JSON: `name`, `latitude`, `longitude`, optional `noaa_station` and `facing_deg`; signed in) |
| GET | `/privacy`, `/terms` | The Privacy Policy and Terms of Use as public web pages (text in `legal/`) |
| GET | `/health` | `ok`, or `degraded` with a list of the failing or stale sources |

All times in answers are UTC. Each beach also has a `timezone` (IANA, e.g. `America/Los_Angeles`), taken from Open-Meteo's answer for its coordinates on the first weather download, so phones can show the beach's own clock. It's `null` until then. Sunrise and sunset are filed under the beach's own calendar day.
| POST | `/refresh` | Starts a refresh now (returns 409 if one is already running) |
| PUT | `/finds/{uuid}` | Create or update a find or marked spot (JSON) |
| PUT | `/finds/{uuid}/photo` | Upload its photo as the raw body (`image/jpeg`, `image/png` or `image/heic`, 10 MB max) |
| GET | `/finds` | The account's finds, newest first |
| GET | `/finds/{uuid}/photo` | Download a find's photo |
| DELETE | `/finds/{uuid}` | Delete a find and its photo |
| POST | `/scan` | Identify a find from 1–3 photos (JSON: base64 JPEG/PNG plus optional context) |
| GET | `/scan/quota` | The account's free scans used and left this month |
| POST | `/auth/guest` | Start a guest account; returns a session token (JSON: optional `legacy_device_id`) |
| POST | `/auth/apple` | Sign in with Apple (JSON: `identity_token`, optional `authorization_code`, `email`). Send the guest's token to keep its data |
| POST | `/auth/signout` | End this session |
| GET | `/me` | The signed-in account |
| DELETE | `/me` | Delete the account and everything it owns |
| GET, PUT | `/me/beaches` | The account's saved beaches (PUT: the whole list plus when it changed; an older list never replaces a newer one) |
| GET, PUT | `/me/alert-prefs` | Great-window alert settings (see "Great window alerts") |
| GET | `/me/scans` | The account's find scan history (newest first, up to 200) |
| PUT, DELETE | `/me/scans/{uuid}` | Upload a scan kept on the phone (safe to repeat), or delete one |
| PUT, DELETE | `/me/push-token` | Register (or remove) this phone for storm alerts (JSON: Expo `token`, optional IANA `timezone`) |

Every endpoint about a user's own data (finds, scans, saved beaches, adding a beach) needs `Authorization: Bearer <token>` from `/auth/guest` or `/auth/apple`, and answers 401 without it.

Each hourly row also says how the wind or swell relates to the beach: `onshore`, `offshore` or `cross-shore`, based on the beach's `facing`. Pass `facing=` (degrees) to use the user's own direction instead of the beach's. The scores use it too.

## Adding any US beach

The app adds a beach where the user taps the map or from a name search. The server does the rest.

- **Tide station:** the nearest NOAA tide prediction station, from NOAA's list of about 3,500 stations. The server downloads that list (`api.tidesandcurrents.noaa.gov/mdapi`), keeps it in SQLite, and updates it weekly. Lookups return the 3 nearest stations with their distance in miles. A station more than 15 miles away (`TIDECUT_STATION_WARN_MILES`) comes with a warning that tides at the beach may be less accurate. A spot with no station within 100 miles (`TIDECUT_STATION_MAX_MILES`) can't be added. The user can pick a station other than the nearest; the nearest is sometimes inside a harbor or lagoon.
- **Facing:** estimated from OpenStreetMap coastline data, using the [Overpass API](https://overpass-api.de) (`TIDECUT_OVERPASS_URL`). OpenStreetMap draws coastlines with the water on the right, so the coast's direction turned 90° points out to sea. The server averages the coastline segments near the closest one, weighting nearer and longer segments more, which smooths out wiggles and picks the nearer side of a barrier island. If Overpass is down, or there's no coastline within about 3 km, the app asks the user to set the arrow. The user's own direction is kept on their phone and sent as `facing=`.
- **Search:** OpenStreetMap's Nominatim, US results only (`TIDECUT_GEOCODER_URL`). Searches go through this server, at most 1 per second, and are cached for a day, as [Nominatim's usage policy](https://operations.osmfoundation.org/policies/nominatim/) requires. Set `TIDECUT_OSM_CONTACT` to an email or URL so OpenStreetMap can reach you. For heavy use, point `TIDECUT_GEOCODER_URL` at your own Nominatim or a commercial Nominatim-compatible service. Show "© OpenStreetMap contributors" wherever results appear; the app does.
- **No duplicates:** adding a beach within 0.5 miles (`TIDECUT_SAME_BEACH_MILES`) of one that already exists with the same tide station returns the existing beach. Everyone who adds that spot shares one forecast.
- **Limit:** each account can add 20 new beaches a day (`TIDECUT_NEW_BEACHES_PER_DAY`). Saved-beach limits (Free 1, Pro unlimited) are enforced in the app.

### Forecast cache

Each beach's tides, waves and weather are stored once and shared by every phone that opens it.

- **When a phone opens a beach,** the stored forecast is served. If it's older than the refresh interval, it is downloaded again in the background for next time. A beach opened for the very first time is downloaded before the server answers.
- **At most one download per beach,** however many phones ask at once. After a failed download, that beach isn't retried on demand for 15 minutes.
- **The scheduler** refreshes featured beaches, and user beaches someone opened in the last 7 days (`TIDECUT_KEEP_WARM_DAYS`). It skips any beach already refreshed in the last half interval. Beaches nobody opens stop being downloaded, so the number of upstream calls grows with how many beaches people actually use, not how many were ever added.
- **`/health`** checks only the featured beaches.

## Finds log

The app saves finds and marked spots on the phone first, then uploads them here when it has signal.

- **Finds belong to the signed-in account** (see [Accounts](#accounts)), so they follow the user to a new phone. Each account only ever sees its own.
- **Uploads are safe to retry.** The phone picks each find's UUID, so a retried upload overwrites the same record instead of creating a duplicate. An older copy never overwrites a newer one; the comparison uses the phone's `updated_at`.
- **Photos are checked.** They must be JPEG, PNG or HEIC, and the file contents must match the declared type. They are saved in the S3-compatible bucket set by `TIDECUT_S3_BUCKET` (Cloudflare R2 on Render; see [DEPLOY.md](DEPLOY.md)), or locally under `TIDECUT_PHOTOS` (default `photos/`, written atomically). If storage can't be reached, uploads answer 503 and the phone retries later.
- **Conditions at the time** (`tidecut/insights.py`, for the app's Pro insights): when a find (not a marked spot) at a known beach is uploaded, the server works out from its stored forecasts the score of the nearest low tide within 6 hours (scored as it would have read then, with the user's facing), the hours from that low, the tide height, the biggest surf in the 72 hours before, and the surf and wind at the time. They're stored with the find and returned as `conditions` (or `null`). Forecast history is kept 14 days, so the cron job retries finds from the last 13 days that couldn't be worked out yet; older ones stay `null`. Changing a find's time or beach works them out again.

## Find scanner

`POST /scan` sends 1–3 photos of a find to Claude and returns Claude's identification as JSON.

- **The prompt lives in [`prompts/find_scanner.md`](prompts/find_scanner.md).** Edit it there; the next scan uses the new version, with no restart needed. Placeholders such as `{{region, e.g. "Treasure Coast, Florida"}}` are filled in from the app's optional fields: `location_type`, `region`, `depth`, `target_id` and `user_notes`. Anything after the name is just an example, and empty fields are left blank.
- **The reply always matches the JSON shape at the bottom of the prompt.** It's sent to the API as a structured-output schema (`RESULT_SCHEMA` in `tidecut/scanner.py`) and checked again on the server. If you change the shape in the prompt, update the schema, `ScanResult`, and the app's `ScanResultView` too.
- **Model:** `claude-opus-5-5` at `medium` effort. You can change both with `TIDECUT_SCAN_MODEL` and `TIDECUT_SCAN_EFFORT`. If Claude declines to answer, the API automatically retries on Anthropic's recommended fallback model.
- **Free limit:** 3 scans per account per calendar month (UTC), set by `TIDECUT_FREE_SCANS`. A scan is counted before Claude is called and refunded if anything fails, so errors never use up a free scan. Once the limit is reached, the server answers `402` with the date the scans reset. It belongs to the account, so signing in again on another phone doesn't reset it. A guest who reinstalls without signing in gets a new guest account and a fresh limit; at most 10 guest accounts an hour can be made from one network.
- **History:** every successful scan is saved in the account (`GET /me/scans`), with the thumbnail and find ID the app sends.
- **Tidecut Pro: unlimited scans.** See [Tidecut Pro](#tidecut-pro) below. Pro scans are still counted, but never refused.
- **API key:** the server reads `TIDECUT_ANTHROPIC_API_KEY` and passes it to the Anthropic client explicitly (`ANTHROPIC_API_KEY` is not used). Without it, scans fail with "The scanner isn't set up yet", and no scan is used up.
- **Privacy:** photos are passed to Claude but not stored by Tidecut. Only the result category and confidence are logged.

## Tidecut Pro

Tidecut Pro is a yearly or monthly subscription sold through Apple in-app purchases and managed with [RevenueCat](https://www.revenuecat.com). The app handles the purchase. The server's only job is to give Pro accounts unlimited find scans, because each scan costs a Claude API call.

- **The server checks with RevenueCat itself.** The app sets RevenueCat's app user ID to the Tidecut account ID, so Pro belongs to the account and follows it to any phone it signs in on. Before each scan, and for `GET /scan/quota`, the server looks the account up with `GET https://api.revenuecat.com/v1/subscribers/{account_id}`. The account is Pro if the `pro` entitlement (`TIDECUT_PRO_ENTITLEMENT`) hasn't expired, or is in a billing grace period. The app's own "Pro" flag is never trusted.
- **Testing:** Settings → About → **Copy my account ID** shows the account's ID (which is its RevenueCat app user ID). Paste it in RevenueCat → Customers and grant the `pro` entitlement to test Pro for free.
- **Secret key:** set `TIDECUT_REVENUECAT_SECRET_KEY` to a RevenueCat secret API key (in the RevenueCat dashboard: Project settings → API keys). Without it, every account gets the free limit, and the server logs a warning on startup.
- **Caching:** a "Pro" answer is kept for 10 minutes. A "not Pro" answer is never cached, so a new subscriber's next scan counts as Pro right away. If RevenueCat can't be reached, an account that was Pro stays Pro until its subscription period ends; others get the free limit.
- **Quota responses** include `"pro": true|false`. For Pro accounts, `limit` and `remaining` are `null`.
- **Beach scores** for more than one saved beach are a Pro feature, but only the app enforces that. The scores endpoints stay open, because the app caches forecasts for offline use.

## Accounts

- **Guests:** on first launch the app calls `POST /auth/guest` and gets a session token, with no sign-in screen. A phone that used Tidecut before accounts existed sends its old device ID, and the guest account takes that ID, so its finds, scan count and Pro subscription carry over unchanged.
- **Sign in with Apple:** the app sends Apple's identity token to `POST /auth/apple`. The server checks it against Apple's public keys (`https://appleid.apple.com/auth/keys`): RS256, issued by `https://appleid.apple.com`, for the bundle ID in `TIDECUT_APPLE_BUNDLE_ID`, and not expired. Apple's `sub` claim identifies the person.
  - If the request comes from a guest and that Apple ID is new, the guest account **becomes** the Apple account: same ID, so nothing moves.
  - If that Apple ID already has an account (the user signed in on another phone first), the guest's finds and photos, saved beaches and scans are **merged into it**, scans used this month are added together, and the guest account is deleted. The answer says `merged_guest: true`, and `guest_was_pro` if the guest had Pro, so the app can move the subscription.
- **Sessions:** tokens are random (`tc_…`). Only a SHA-256 hash is stored, and they don't expire. Signing out deletes that session.
- **Deleting an account** (`DELETE /me`) removes its finds and photo files, scans, saved beaches, scan count and sessions. Beaches it added stay, with the link to it removed. It also asks RevenueCat to delete the customer (`DELETE /v1/subscribers/{id}`, needs the secret key), and revokes Sign in with Apple, as Apple asks apps to. Revoking needs a Sign in with Apple key: set `TIDECUT_APPLE_TEAM_ID`, `TIDECUT_APPLE_KEY_ID` and `TIDECUT_APPLE_PRIVATE_KEY_FILE` (the `.p8` file from Apple Developer → Keys). With those set, the server exchanges the one-time authorization code at sign-in for a refresh token, and revokes it on deletion. Without them, sign-in works and revocation is skipped. Deleting the account doesn't cancel an App Store subscription; the app tells the user how.
- **Old databases** are upgraded on startup: the `device_id` columns of finds and scan counts become `user_id`.

## Storm alerts

A Tidecut Pro feature: one push notification per beach per storm, when a saved beach's forecast shows surf building well above normal, followed by calmer surf at a low tide. The notification gives the best window after the storm.

- **When it runs:** after every scheduled refresh, for each Pro account with a registered phone, on each of its saved beaches with alerts on (`storm_alerts` on each saved beach, on by default). Saved beaches with alerts on are kept refreshed even if nobody opens them.
- **What counts as a storm:** a run of forecast hours with surf at least 2× the beach's median or over 6 ft. These are the same "big surf" thresholds as the score (`[storm_surf]` in `scoring.toml`). Runs less than 12 hours apart are one storm. The storm must be under way or still ahead.
- **The window:** the best-scoring low tide after the storm ends, up to 72 hours later and before any next storm. Surf at that low must be at most 4.5 ft and at most 1.5× the median. The window is that low ±2 hours, and it must start at least 3 hours from now. The score uses the user's own facing for the beach. Until there's a calm low tide, no alert is sent; the next refresh checks again. All of these are in `[storm_alert]` in `scoring.toml`.
- **Once per storm:** each alert is recorded. A later detection that overlaps an alerted storm, or comes within 36 hours of it (forecasts shift), is the same storm, so it isn't alerted again.
- **Sending:** through Expo's push service (`https://exp.host/--/api/v2/push/send`), in batches of 100, to every phone on the account. Times are on the beach's clock (its `timezone`), and the zone is named ("PST") when it isn't the phone's; if the beach's zone isn't known yet, the phone's zone is used. Tapping the notification opens the beach. A phone Expo reports as `DeviceNotRegistered` is forgotten. If the push service can't be reached, nothing is recorded and the alert goes out after the next refresh.
- **Settings:** `TIDECUT_STORM_ALERTS=0` turns alerts off. `TIDECUT_EXPO_ACCESS_TOKEN` is needed only if "enhanced push security" is on for the project at expo.dev.
- **Accounts:** deleting an account removes its phones and alert history. Signing in on a phone moves that phone's token to the new account.

## Great window alerts

Also Tidecut Pro: "Great detecting tomorrow at Vero Beach", the evening before a daylight low tide that scores at least the account's minimum (8 unless changed). Code: `tidecut/great_window.py`.

- **When it runs:** after every scheduled refresh, straight after storm alerts, for each Pro account with a registered phone and great-window alerts on, on each saved beach with alerts on (the same per-beach switch as storm alerts).
- **When it's sent:** between 5 and 10 PM on the account's clock (the time zone of its most recently registered phone), and not during its quiet hours. The cron job runs every 3 hours, so every evening has at least one run.
- **Which low:** tomorrow's best low tide (the beach's calendar day) that scores at least the minimum and falls in daylight (within an hour of sunrise or sunset, as in the score). The score uses the user's own facing.
- **Limits:** at most one per beach per day. A window a storm alert already covered never gets a great-window alert, and the storm alerter skips a window a great-window alert already covered (lows within 4 hours count as the same window).
- **Settings:** `GET`/`PUT /me/alert-prefs` (JSON: `great_windows`, `min_score` 1–10, `quiet_start` and `quiet_end` as hours 0–23 or both `null`). The app shows them in Settings → Storm alerts, with a minimum of 5–10. `TIDECUT_GREAT_WINDOW_ALERTS=0` turns them off for the whole server.
- **Accounts:** deleting an account removes its settings and alert history; signing in merges a guest's settings only if the account had none.

## Detecting scores

`GET /beaches/{id}/scores` scores every low tide in the next 7 days. Each low tide starts at 5 and gets points added or taken away. All thresholds and points are in **`scoring.toml`**, so you can tune them there. Restart the server after editing it, or point `TIDECUT_SCORING` at a different file.

| Rule | Points |
|---|---|
| How low this low tide is, compared with the other low tides this week: lowest 25% / below median / top 25% | +2 / +1 / −1 |
| Peak surf in the prior 72 h is at least 2× the beach's median, or over 6 ft | +2 |
| …otherwise, it's over 4 ft and at least 1.3× the median | +1 |
| …and those waves came in 25–50° off the direction the beach faces | +1 |
| Surf at low tide over 6.5 ft / over 4.5 ft | −2 / −1 |
| Thunderstorm within 2 h of the low tide | −3 |
| Rain chance 60%+ within 2 h | −1 |
| Wind 25+ mph within 2 h | −1 |
| Low tide more than 1 h before sunrise or after sunset | −1 |

The final score is limited to the range 1–10. Each reason reads like `"+2: One of the lowest low tides this week (0.1 ft), exposing more beach."`. When data is missing, the reason says so and the rule adds no points.

The beach's "median" wave height comes from the stored data, which covers about 2–3 weeks. Put `"median_wave_ft": 2.5` on a beach in `beaches.json` to use a fixed typical surf height instead.

## When an API is down

- The three sources are fetched separately for each beach. If NOAA is down, the wave and weather data still update.
- Timeouts, connection errors and HTTP 429/5xx are retried with backoff (1s, 2s, …). Permanent errors fail immediately and log the API's reason. These include a bad station ID (NOAA returns HTTP 200 with an error body), an Open-Meteo HTTP 400, malformed data, and wave data that is empty because the point is on land.
- A failed fetch never deletes existing data. The API keeps serving the last good data, and each source's status shows `last_success`, `last_error`, `consecutive_failures` and `stale`. A source is stale when it hasn't succeeded for more than 2 refresh intervals plus 1 hour.
- Every attempt, retry and failure is logged with the beach and the source.
- Rows older than 14 days are deleted after each refresh.

## Settings (environment variables)

| Variable | Default |
|---|---|
| `DATABASE_URL` | none (Postgres; without it, the SQLite file below) |
| `TIDECUT_DB` | `tidecut.db` (SQLite file, local development) |
| `TIDECUT_SCHEDULER` | `1` (`0`: the cron job refreshes instead, as on Render) |
| `TIDECUT_S3_BUCKET`, `TIDECUT_S3_ENDPOINT`, `TIDECUT_S3_REGION`, `TIDECUT_S3_ACCESS_KEY_ID`, `TIDECUT_S3_SECRET_ACCESS_KEY` | none (find photos in an S3-compatible bucket such as Cloudflare R2; without them, the `TIDECUT_PHOTOS` folder) |
| `TIDECUT_BEACHES` | `beaches.json` |
| `TIDECUT_REFRESH_HOURS` | `3` |
| `TIDECUT_REFRESH_ON_START` | `1` |
| `TIDECUT_HTTP_TIMEOUT` | `20` (seconds) |
| `TIDECUT_HTTP_RETRIES` | `3` |
| `TIDECUT_FORECAST_DAYS` | `7` |
| `TIDECUT_LOG_LEVEL` | `INFO` |
| `TIDECUT_SCORING` | `scoring.toml` |
| `TIDECUT_PHOTOS` | `photos` (where find photos are stored) |
| `TIDECUT_MAX_PHOTO_MB` | `10` |
| `TIDECUT_ANTHROPIC_API_KEY` | none (required for the find scanner) |
| `TIDECUT_SCAN_MODEL` | `claude-opus-5-5` |
| `TIDECUT_SCAN_EFFORT` | `medium` (`low`, `medium`, `high`, `xhigh` or `max`) |
| `TIDECUT_FREE_SCANS` | `3` (per account per month) |
| `TIDECUT_SCAN_PROMPT` | `prompts/find_scanner.md` |
| `TIDECUT_REVENUECAT_SECRET_KEY` | none (without it, no account gets Tidecut Pro's unlimited scans, and deleting an account can't delete its RevenueCat record) |
| `TIDECUT_PRO_ENTITLEMENT` | `pro` (the RevenueCat entitlement ID) |
| `TIDECUT_STATION_WARN_MILES` | `15` (warn when the tide station is farther than this) |
| `TIDECUT_STATION_MAX_MILES` | `100` (no beach without a station this close) |
| `TIDECUT_SAME_BEACH_MILES` | `0.5` (closer than this, with the same station, reuses a beach) |
| `TIDECUT_KEEP_WARM_DAYS` | `7` |
| `TIDECUT_NEW_BEACHES_PER_DAY` | `20` (per account) |
| `TIDECUT_APPLE_BUNDLE_ID` | `app.tidecut` (Sign in with Apple tokens must be for this app) |
| `TIDECUT_STORM_ALERTS` | `1` (`0` turns storm alerts off) |
| `TIDECUT_GREAT_WINDOW_ALERTS` | `1` (`0` turns great-window alerts off) |
| `TIDECUT_EXPO_ACCESS_TOKEN` | none (only if enhanced push security is on at expo.dev) |
| `TIDECUT_APPLE_TEAM_ID`, `TIDECUT_APPLE_KEY_ID`, `TIDECUT_APPLE_PRIVATE_KEY_FILE` | none (optional; needed to revoke Sign in with Apple when an account is deleted) |
| `TIDECUT_FETCH_ON_DEMAND` | `1` (download a stale beach when a phone opens it) |
| `TIDECUT_GEOCODER_URL` | `https://nominatim.openstreetmap.org/search` |
| `TIDECUT_OVERPASS_URL` | `https://overpass-api.de/api/interpreter` |
| `TIDECUT_OSM_CONTACT` | none (an email or URL sent to OpenStreetMap's services; recommended) |

## Tests

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest
```

The tests mock all three APIs, so they don't need network access.
