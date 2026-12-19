# Deploying Tidecut on Render

`render.yaml` is a [Render Blueprint](https://render.com/docs/blueprint-spec). It creates three things:

| Resource | Name | What it does | Plan in the Blueprint |
|---|---|---|---|
| Web service | `tidecut-api` | The API the iPhone app talks to. Health check: `GET /health` | `0.5c-512mb`. `free` also works, but it sleeps after 15 idle minutes and takes about a minute to wake |
| Cron job | `tidecut-refresh` | Every 3 hours (`7 */3 * * *`, UTC): updates NOAA's station list (weekly), refreshes forecasts, sends storm alerts | `0.5c-512mb`, the smallest cron plan (cron jobs have no free plan; minimum $1 a month) |
| Postgres | `tidecut-db` | Accounts, finds, forecasts, everything except photos | `0.1c-256mb`. Avoid `free`: it expires after 30 days and has no backups |

Find photos are kept in **Cloudflare R2** (any S3-compatible bucket works), not on Render: Render's disk is wiped on every deploy and restart. R2 is free for the first 10 GB a month, then $0.015 per GB-month, with no charge for downloads.

Push notifications for storm alerts go through **Expo's push service**. Nothing to host.

## One-time setup

### 1. Cloudflare R2 (photos)

1. In the Cloudflare dashboard: **R2 → Create bucket**, named `tidecut-photos`. If you use another name, change `TIDECUT_S3_BUCKET` in `render.yaml`. Leave it private: the app only gets photos through the API, which checks the account.
2. **R2 → Manage API tokens → Create API token**, with **Object Read & Write** on that bucket. Keep the **Access Key ID** and **Secret Access Key**.
3. Your endpoint is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. The account ID is on the R2 overview page.

### 2. Create the Blueprint on Render

1. Push this repo to GitHub, with `render.yaml` on `main`.
2. In Render: **New → Blueprint**, pick the repo. Render shows the three resources.
3. Render asks for every variable marked `sync: false` (see the table below). The web service and the cron job each ask for their own. Paste the values and click **Apply**.
4. Optional, for revoking Sign in with Apple when an account is deleted: open `tidecut-api` → **Environment → Secret Files** and add your `.p8` key as `AuthKey.p8`. Then set `TIDECUT_APPLE_TEAM_ID`, `TIDECUT_APPLE_KEY_ID` and `TIDECUT_APPLE_PRIVATE_KEY_FILE=/etc/secrets/AuthKey.p8`.

The first deploy creates the database tables. Migrations run automatically whenever the server or cron job starts, and are recorded in `schema_migrations`. Check `https://tidecut-api.onrender.com/health`: `"database": true` means the API is up. The status says `degraded` until the cron job's first run has downloaded forecasts. To fill them in right away, open `tidecut-refresh` and click **Trigger Run**.

### 3. Privacy Policy and Terms of Use

The server publishes them at `https://tidecut-api.onrender.com/privacy` and `/terms`. The text is in `legal/privacy.html` and `legal/terms.html`; your name, contact email and the date come from the `TIDECUT_LEGAL_*` variables. The app links to both from Settings → About and from the paywall. In App Store Connect:

- Put the `/privacy` URL in **App Privacy → Privacy Policy URL**.
- Keep Apple's **Standard EULA** as the license agreement. The Terms of Use say it applies, and supplement it.
- For **App Privacy** ("nutrition label"), here is what the app collects, all linked to the user's account, none used for tracking:
  - Precise location (finds and spots)
  - Photos (attached to finds; scan thumbnails)
  - User ID
  - Email address (only with Sign in with Apple)
  - Purchases (through RevenueCat)
  - Other user content (notes, beach names, scan details)

  All of it is used for app functionality.

Both documents are a starting point written from what the code does. Have them reviewed by a lawyer before launch.

### 4. Point the app at the server

Release builds (the `preview` and `production` profiles in `app/eas.json`) already use `https://tidecut-api.onrender.com`; it's also the fallback in `app/src/lib/server.ts` for any non-development build. If Render added a suffix to your service's address, change it in both places. Development builds keep using `http://localhost:8000` unless you set:

```bash
cd app
echo 'EXPO_PUBLIC_API_URL=https://tidecut-api.onrender.com' >> .env.local
```

**Settings → Server address** still lets you point a phone somewhere else. Only development builds may use plain `http://` addresses on your network (`app/app.config.js`); release builds need HTTPS. Shipping steps for the App Store are in `docs/APP_STORE.md`.

## Environment variables

**Secret** values are never written in `render.yaml`. Render asks for them when the Blueprint is created. To add one later, use the service's **Environment** page.

| Variable | Secret | Web | Cron | Set by | Notes |
|---|---|---|---|---|---|
| `DATABASE_URL` | yes | ✓ | ✓ | Blueprint (`fromDatabase`) | Postgres connection string. Without it, a local SQLite file (`TIDECUT_DB`) is used |
| `TIDECUT_ANTHROPIC_API_KEY` | **yes** | ✓ | | you | Claude API key for the find scanner |
| `TIDECUT_REVENUECAT_SECRET_KEY` | **yes** | ✓ | ✓ | you | RevenueCat **secret** key (`sk_…`): checks Pro for scans and storm alerts, and deletes customers on account deletion |
| `TIDECUT_S3_ACCESS_KEY_ID` | **yes** | ✓ | | you | R2 API token's Access Key ID |
| `TIDECUT_S3_SECRET_ACCESS_KEY` | **yes** | ✓ | | you | R2 API token's Secret Access Key |
| `TIDECUT_EXPO_ACCESS_TOKEN` | **yes** | | ✓ | you, optional | Only if "enhanced push security" is on for the project at expo.dev; otherwise leave empty |
| `TIDECUT_APPLE_PRIVATE_KEY_FILE` | path to a secret file | ✓ | | you, optional | `/etc/secrets/AuthKey.p8`. The `.p8` file itself is the secret (Secret Files) |
| `TIDECUT_S3_ENDPOINT` | no | ✓ | | you | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `TIDECUT_OSM_CONTACT` | no | ✓ | | you | An email or URL, sent to OpenStreetMap's search and coastline services as their usage policy asks |
| `TIDECUT_LEGAL_NAME` | no | ✓ | | you | Who operates Tidecut (your name or company), shown in the Privacy Policy and Terms of Use |
| `TIDECUT_LEGAL_CONTACT` | no | ✓ | | you | Email address for privacy and support questions, shown in both documents |
| `TIDECUT_LEGAL_GOVERNING_LAW` | no | ✓ | | you, optional | e.g. `the State of Indiana`. Leave empty to leave the governing-law sentence out of the terms |
| `TIDECUT_LEGAL_EFFECTIVE_DATE` | no | ✓ | | optional | The date shown on both documents (default December 1, 2026). Update it when you change them |
| `TIDECUT_APPLE_TEAM_ID`, `TIDECUT_APPLE_KEY_ID` | no | ✓ | | you, optional | With the `.p8` file: revokes Sign in with Apple on account deletion |
| `TIDECUT_S3_BUCKET` | no | ✓ | ✓ | Blueprint | `tidecut-photos`. Without it, photos go to a local folder (development only) |
| `TIDECUT_S3_REGION` | no | ✓ | ✓ | Blueprint | `auto` for R2 |
| `TIDECUT_APPLE_BUNDLE_ID` | no | ✓ | ✓ | Blueprint | `app.tidecut`. Sign in with Apple tokens must be for this app |
| `TIDECUT_SCHEDULER` | no | ✓ | | Blueprint | `0` on the web service: the cron job refreshes |
| `TIDECUT_REFRESH_ON_START` | no | ✓ | | Blueprint | `0` |
| `TIDECUT_REFRESH_HOURS` | no | ✓ | ✓ | Blueprint | `3`. How old a forecast may get before it's downloaded again. Keep it in step with the cron schedule |
| `TIDECUT_STORM_ALERTS` | no | ✓ | ✓ | Blueprint | `1`; `0` turns storm alerts off |
| `TIDECUT_GREAT_WINDOW_ALERTS` | no | ✓ | ✓ | Blueprint | `1`; `0` turns great-window alerts off |
| `TIDECUT_LOG_LEVEL` | no | ✓ | ✓ | Blueprint | `INFO` |
| `PORT` | no | ✓ | | Render | The web service listens on it (`--port $PORT`) |
| `PYTHON_VERSION` | no | | | `.python-version` | The repo pins Python 3.13 |

Optional tuning, all with sensible defaults (see `README.md`): `TIDECUT_FREE_SCANS`, `TIDECUT_SCAN_MODEL`, `TIDECUT_SCAN_EFFORT`, `TIDECUT_MAX_PHOTO_MB`, `TIDECUT_FORECAST_DAYS`, `TIDECUT_HTTP_TIMEOUT`, `TIDECUT_HTTP_RETRIES`, `TIDECUT_STATION_WARN_MILES`, `TIDECUT_STATION_MAX_MILES`, `TIDECUT_SAME_BEACH_MILES`, `TIDECUT_KEEP_WARM_DAYS`, `TIDECUT_NEW_BEACHES_PER_DAY`, `TIDECUT_GEOCODER_URL`, `TIDECUT_OVERPASS_URL`, `TIDECUT_PRO_ENTITLEMENT`, `TIDECUT_DB_POOL_SIZE` (Postgres connections per process, default 10).

## Running against Postgres locally

```bash
DATABASE_URL=postgresql://user:password@localhost:5432/tidecut .venv/bin/uvicorn tidecut.api:create_app --factory
DATABASE_URL=... .venv/bin/python -m tidecut.jobs          # one refresh cycle, like the cron job
```

Run the test suite on Postgres too (each test gets its own schema, dropped afterwards):

```bash
TIDECUT_TEST_DATABASE_URL=postgresql://user:password@localhost:5432/tidecut_test .venv/bin/pytest
```

## Before going live

- **Open-Meteo** forecasts are free for non-commercial use only. A paid app needs one of their [commercial plans](https://open-meteo.com/en/pricing). The free API also rate-limits busy servers (HTTP 429). Refreshes retry, and a failed source keeps its last good data.
- **OpenStreetMap's** public search (Nominatim) and Overpass servers are for light use. For heavy use, point `TIDECUT_GEOCODER_URL` and `TIDECUT_OVERPASS_URL` at a paid or self-hosted service.
- The web service runs one process. The in-memory limits (new guest accounts per network, the search rate limit) are per process. If you scale to several instances, move them to the database or Redis.
