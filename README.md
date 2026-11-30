# Tidecut backend

A small service that collects beach conditions for metal detecting. For each beach it collects:

- **High/low tide predictions** from NOAA Tides & Currents (from yesterday through the next 7 days)
- **Hourly waves**: height, direction and period from the Open-Meteo Marine API (the past 3 days plus 7 days ahead)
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
| GET | `/health` | `ok`, or `degraded` with a list of the failing or stale sources |
| POST | `/refresh` | Starts a refresh now (returns 409 if one is already running) |

Each hourly row also says how the wind or swell relates to the beach: `onshore`, `offshore` or `cross-shore`, based on the beach's `facing`.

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

## Tests

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest
```

The tests mock all three APIs, so they don't need network access.
