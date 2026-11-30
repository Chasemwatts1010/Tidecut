# Tidecut backend

> The iPhone app is in [`app/`](app/README.md).

A small service that collects beach conditions for metal detecting. For each beach it collects:

- **High/low tide predictions** from NOAA Tides & Currents (from yesterday through the next 7 days)
- **Hourly waves**: height, direction and period from the Open-Meteo Marine API (the past 3 days plus 8 days ahead)
- **Hourly weather**: rain chance, wind speed/direction/gusts and WMO weather code, plus daily sunrise/sunset, from the Open-Meteo forecast API

It refreshes on a timer (every 3 hours by default), saves everything in SQLite and serves it as JSON. All times are UTC.

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn tidecut.api:create_app --factory --port 8000
```

A refresh runs as soon as the server starts and then repeats every `TIDECUT_REFRESH_HOURS` hours. To refresh once without the server (e.g. from cron):

```bash
.venv/bin/python -m tidecut.refresh
```

It exits with status 1 only if every source failed for every beach.

## Beaches

Edit `beaches.json`:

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
| GET | `/beaches` | Every beach with the status of each data source |
| GET | `/beaches/{id}?hours_back=72&hours_ahead=168` | Tides, sunrise/sunset, hourly waves and hourly weather for that window |
| GET | `/beaches/{id}/scores` | A 1–10 detecting score with plain-English reasons for every low tide in the next 7 days |
| GET | `/health` | `ok`, or `degraded` with a list of the failing or stale sources |
| POST | `/refresh` | Starts a refresh now (returns 409 if one is already running) |
| PUT | `/finds/{uuid}` | Create or update a find or marked spot (JSON) |
| PUT | `/finds/{uuid}/photo` | Upload its photo as the raw body (`image/jpeg`, `image/png` or `image/heic`, 10 MB max) |
| GET | `/finds` | This device's finds, newest first |
| GET | `/finds/{uuid}/photo` | Download a find's photo |
| DELETE | `/finds/{uuid}` | Delete a find and its photo |
| POST | `/scan` | Identify a find from 1–3 photos (JSON: base64 JPEG/PNG plus optional context) |
| GET | `/scan/quota` | This device's free scans used and left this month |

Each hourly row also says how the wind or swell relates to the beach: `onshore`, `offshore` or `cross-shore`, based on the beach's `facing`.

## Finds log

The app saves finds and marked spots on the phone first, then uploads them here when it has signal.

- **No accounts yet.** Every request needs an `X-Device-Id` header: a random ID the phone makes once. Each phone only sees its own finds. Anyone who knows a device ID can read that phone's finds, so add real accounts before hosting this publicly.
- **Uploads are safe to retry.** The phone picks each find's UUID, so a retried upload overwrites the same record instead of creating a duplicate. An older copy never overwrites a newer one; the comparison uses the phone's `updated_at`.
- **Photos are checked.** They must be JPEG, PNG or HEIC, and the file contents must match the declared type. They are saved under `TIDECUT_PHOTOS` (default `photos/`) and written atomically, so a half-finished upload is never served.

## Find scanner

`POST /scan` sends 1–3 photos of a find to Claude and returns Claude's identification as JSON.

- **The prompt lives in [`prompts/find_scanner.md`](prompts/find_scanner.md).** Edit it there; the next scan uses the new version, with no restart needed. Placeholders such as `{{region, e.g. "Treasure Coast, Florida"}}` are filled in from the app's optional fields: `location_type`, `region`, `depth`, `target_id` and `user_notes`. Anything after the name is just an example, and empty fields are left blank.
- **The reply always matches the JSON shape at the bottom of the prompt.** It's sent to the API as a structured-output schema (`RESULT_SCHEMA` in `tidecut/scanner.py`) and checked again on the server. If you change the shape in the prompt, update the schema, `ScanResult`, and the app's `ScanResultView` too.
- **Model:** `claude-opus-5-5` at `medium` effort. You can change both with `TIDECUT_SCAN_MODEL` and `TIDECUT_SCAN_EFFORT`. If Claude declines to answer, the API automatically retries on Anthropic's recommended fallback model.
- **Free limit:** 3 scans per device per calendar month (UTC), set by `TIDECUT_FREE_SCANS`. A scan is counted before Claude is called and refunded if anything fails, so errors never use up a free scan. Once the limit is reached, the server answers `402` with the date the scans reset. Reinstalling the app resets the device ID, so this limit stays loose until accounts exist.
- **Tidecut Pro: unlimited scans.** See [Tidecut Pro](#tidecut-pro) below. Pro scans are still counted, but never refused.
- **API key:** the server reads `TIDECUT_ANTHROPIC_API_KEY` and passes it to the Anthropic client explicitly (`ANTHROPIC_API_KEY` is not used). Without it, scans fail with "The scanner isn't set up yet", and no scan is used up.
- **Privacy:** photos are passed to Claude but not stored by Tidecut. Only the result category and confidence are logged.

## Tidecut Pro

Tidecut Pro is an annual subscription sold through Apple in-app purchases and managed with [RevenueCat](https://www.revenuecat.com). The app handles the purchase. The server's only job is to give Pro devices unlimited find scans, because each scan costs a Claude API call.

- **The server checks with RevenueCat itself.** The app sets RevenueCat's app user ID to its device ID, the same `X-Device-Id` it sends here. Before each scan, and for `GET /scan/quota`, the server looks the device up with `GET https://api.revenuecat.com/v1/subscribers/{device_id}`. The device is Pro if the `pro` entitlement (`TIDECUT_PRO_ENTITLEMENT`) hasn't expired, or is in a billing grace period. The app's own "Pro" flag is never trusted.
- **Secret key:** set `TIDECUT_REVENUECAT_SECRET_KEY` to a RevenueCat secret API key (in the RevenueCat dashboard: Project settings → API keys). Without it, every device gets the free limit, and the server logs a warning on startup.
- **Caching:** a "Pro" answer is kept for 10 minutes. A "not Pro" answer is never cached, so a new subscriber's next scan counts as Pro right away. If RevenueCat can't be reached, a device that was Pro stays Pro until its subscription period ends; other devices get the free limit.
- **Quota responses** include `"pro": true|false`. For Pro devices, `limit` and `remaining` are `null`.
- **Beach scores** for more than one saved beach are a Pro feature, but only the app enforces that. The scores endpoints stay open, because the app caches forecasts for offline use.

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
| `TIDECUT_DB` | `tidecut.db` |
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
| `TIDECUT_FREE_SCANS` | `3` (per device per month) |
| `TIDECUT_SCAN_PROMPT` | `prompts/find_scanner.md` |
| `TIDECUT_REVENUECAT_SECRET_KEY` | none (without it, no device gets Tidecut Pro's unlimited scans) |
| `TIDECUT_PRO_ENTITLEMENT` | `pro` (the RevenueCat entitlement ID) |

## Tests

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest
```

The tests mock all three APIs, so they don't need network access.
