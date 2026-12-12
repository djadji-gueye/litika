# Vitals monitoring platform

Real-time monitoring of SpO2 and temperature for 5 simulated patient monitors.
**NestJS** API, **Angular** web app, **PostgreSQL**, **MQTT**. The UI is in French, the code in English.

The goal that drove every decision: **no measurement and no alarm is ever lost**, and when data is lost
at the source anyway, the platform says so instead of hiding it.

## Run it

Requirements: Node.js 24+ (npm 11), Docker with Compose.

```bash
cp .env.example .env     # defaults work as is
npm ci
docker compose up -d     # PostgreSQL + monitor simulator (MQTT broker included)
npm run dev              # API on :3000, web on :4200
```

Open http://localhost:4200. The API creates its tables at startup (`apps/api/db/001_init.sql`, idempotent),
so there is no separate migration step.

```bash
npm test                 # API + web unit tests (the API integration tests need PostgreSQL: docker compose up -d)
npm run check-env        # starter's environment check
```

If port 5432 is already used on your machine, set `DB_PORT` and `DATABASE_URL` in `.env` to another port.

## What it does

| Screen | Content |
|---|---|
| Overview | 5 monitors, live values, patients in alarm first, explicit states (loading, no data, sensor unplugged, sending stopped, connection lost) |
| Patient detail | live curves (1 min / 15 min / 1 h), hover cursor with tooltip, alarm markers, threshold lines, normal zone, period statistics, threshold **preview** before applying, event journal, alarm timeline, acknowledgment |
| Alarms and thresholds | alarm history with filters and CSV export, acknowledgment with mandatory reason, thresholds and start/stop per monitor with command confirmation |
| Alarm sound | critical sound in a loop until the alarm is acknowledged or over, distinct technical sound, one sound at a time (critical first), "mute 2 min" (a new alarm restarts the sound immediately), "enable sound" button, state always visible |

An alarm is never signalled by colour alone (icon, text, border). An unavailable value is shown as `--`.
Errors shown to the user are generic; the technical cause goes to the logs.

## Architecture

```mermaid
flowchart LR
  SIM["Simulator<br/>5 monitors, 5 msg/s each"] -- "MQTT QoS 1<br/>vitals, alerts" --> CONS["MqttConsumer<br/>persistent session, manual ACK"]
  CONS --> ING["IngestionService<br/>idempotent writes + gap detection"]
  ING --> PG[("PostgreSQL")]
  ING -- "after commit" --> SSE["SSE /api/stream"]
  SSE --> WEB["Angular app"]
  WEB -- "REST" --> API["REST controllers"]
  API --> PG
  API -- "commands" --> SIM
  REC["ReconcileService"] -- "GET /monitors every 10 s" --> SIM
  REC --> PG
```

### No data loss: how

1. **Persistent MQTT session.** Fixed `clientId`, `clean: false`, subscription at QoS 1: while the API is down,
   the broker queues messages for it.
2. **Manual acknowledgment after commit.** The MQTT ACK is sent only once the row is stored
   (`handleMessage` override in `mqtt-consumer.service.ts`). If the process dies between receiving and
   storing, the broker redelivers. Messages are handled one at a time, so a slow database naturally slows the
   consumption instead of growing a memory buffer.
3. **Idempotent writes.** `measurements` has the primary key `(device_id, sequence, ts)` and inserts use
   `ON CONFLICT DO NOTHING`: a message received twice is stored once (covered by a test on a real PostgreSQL).
   The timestamp is part of the key because `sequence` restarts at 1 when the simulator restarts.
   Alarms are upserted by `alert_id`, and "raised" and "cleared" are merged whatever their order.
4. **Database slow or down.** The write is retried with exponential backoff (500 ms up to 15 s) and the message
   is not acknowledged meanwhile. The MQTT client reconnects by itself.
5. **Realtime is pushed after the commit**: the UI never shows data that is not stored.
6. **Missing messages are detected, not hidden.** Each monitor numbers its messages. When `sequence` jumps, a
   `gap` event (`fromSequence`, `toSequence`, `missing`) is recorded and shown in the patient journal
   ("Données manquantes : séquences 1 090 → 1 099"). The baseline survives an API restart because the first
   message after a start is compared with the last stored one. The event is written before the measurement, and
   a unique index makes a replay a no-op.
7. **Alarms started while the API was down.** MQTT messages are not retained, so a "raised" can be missed.
   `ReconcileService` compares our active alarms with the simulator's state (`GET :8080/monitors`) at every
   broker connection and every 10 s: it creates the alarms we never heard about (flagged `reconciled`, with an
   approximate start time) and closes alarms whose "cleared" was lost, so none stays stuck and sounding forever.

**Limit, stated plainly.** If the simulator publishes while no client is subscribed (or its broker does not keep
our session), those messages never reach the database: no client-side design can recover them. The platform
detects and reports them (point 6) but cannot restore the values.

> TODO(before submitting): paste here the result of the interruption test (stop the API 15 s, restart it,
> then run the `lag()` query from the section "Verify" below) and say whether a gap was reported.

### Data model

| Table | Purpose |
|---|---|
| `measurements` | one row per message: `device_id, patient_id, sequence, ts, scenario, spo2, temperature` (nullable). PK `(device_id, sequence, ts)`, index `(device_id, ts DESC)` |
| `alarms` | one row per `alert_id`: start (`raised_at`, `raised_value`), end (`cleared_at`), type, severity, parameter, operator, threshold, `reconciled` |
| `alarm_acknowledgments` | who, when, mandatory reason, optional comment |
| `device_events` | commands sent (with their confirmed or pending status) and detected `gap` events: the source of the event journal |

One row per message (rather than batches or aggregates) keeps the raw data intact and makes idempotence trivial.
At 25 rows/s (about 2 M/day) a single PostgreSQL handles it; see "Next steps" for retention.

### Realtime

Server-Sent Events (`GET /api/stream`): the data flow is one-way (commands go through REST), the browser reconnects
natively, and it needs no extra dependency. Events: `vitals`, `alert`, `ack`, `link` (API to broker state) and
`ping`. On every (re)connection the web app reloads a snapshot from REST, so a gap in the live feed never hides
an active alarm.

### Commands

`POST /api/monitors/:deviceId/commands` validates the body strictly (it is never forwarded unchecked), publishes
it over MQTT, then waits up to 3 s for the monitor's reported state to reflect it (`GET :8080/monitors`).
The answer is `confirmed` or `pending`; the UI shows "En attente" until the state is confirmed.

### REST API

| Endpoint | Role |
|---|---|
| `GET /api/monitors` | monitors with latest values and active alarms |
| `GET /api/monitors/state` | monitors' real configuration (thresholds, sending on/off) |
| `GET /api/monitors/:id/measurements` | history of a period, newest first, keyset pagination (`cursor`) |
| `GET /api/monitors/:id/series?period=1m\|15m\|1h` | about 300 averaged buckets plus min / max / average of the period |
| `GET /api/monitors/:id/events?period=` | command and gap journal |
| `POST /api/monitors/:id\|all/commands` | send a command |
| `GET /api/alarms?status=active\|cleared&deviceId=&limit=&offset=` | alarms, active and past |
| `POST /api/alarms/:id/acknowledge` | acknowledge (name and reason required) |
| `GET /api/stream` | SSE |

## Choices and trade-offs

- **`pg` instead of an ORM.** The data access is a handful of statements whose behaviour matters
  (`ON CONFLICT`, `DISTINCT ON`, bucketed aggregation, keyset pagination); plain SQL keeps them explicit and
  reviewable. Cost: no generated types, rows are mapped by hand.
- **Schema applied at startup** from an idempotent SQL file: `docker compose up` then `npm run dev` just works.
  A real deployment would use a migration tool.
- **Averaged buckets for charts.** 1 h at 5 msg/s is 18 000 points per monitor; the API returns about 300.
  Min and max of each bucket are returned but not drawn yet, so a short spike can be smoothed away in the 1 h view.
- **Charts in hand-written SVG** (one component of about 200 lines) instead of a charting library: full control of the cursor,
  markers, threshold preview and gaps, and nothing to hide behind when explaining it.
- **Freshness uses the browser clock**, not the simulator's timestamps, so a drifting clock cannot make every
  monitor look stopped.
- **Latest values in memory**, seeded from the database at startup: fast reads, nothing authoritative.
- **No authentication.** The acknowledging person types their name (remembered in the browser). Acceptable for
  this exercise, not for a hospital.
- **One API instance.** A fixed MQTT `clientId` with a persistent session means a second instance would take the
  first one's place. Scaling out needs MQTT 5 shared subscriptions or a dedicated ingestion service.
- **Reconciled alarms have an approximate start time** (the moment we noticed them), flagged in the database.
  The simulator's `/monitors` endpoint is documented as a debugging tool; a real monitor fleet would need a
  proper state-resynchronisation mechanism.

## Tests

- **Ingestion (real PostgreSQL)**: a message received twice is stored once; a sequence reused after a simulator
  restart is kept; `raised` / `cleared` merge in any order; a real "cleared" closes a reconciled twin;
  gaps are recorded once, across an API restart, and not reported when the sequence goes back.
- **Pure logic**: command validation, "command applied" check, alarm reconciliation diff, gap detection.
- **Alarm sound**: priority, mute for 2 minutes, a new alarm cancelling the mute, locked / silent states.
- **Front logic**: monitor states and ordering, alarm table filters and CSV, chart maths, thresholds diff,
  time out of range, event journal, alarm timeline.

Not covered: browser end-to-end tests, and the audio playback itself (jsdom has no audio; the decision logic
is tested, the playback is checked by hand).

## Verify the no-loss behaviour yourself

```bash
# 1. Continuity per monitor: rows == max - min + 1 when nothing is missing
docker compose exec db psql -U starter -d starter -c \
 "select device_id, count(*), min(sequence), max(sequence) from measurements group by 1 order by 1"

# 2. Stop the API for 15 s, restart it, then look for jumps in the sequence
docker compose exec db psql -U starter -d starter -c "
select device_id, prev_seq, sequence, ts from (
  select device_id, sequence, ts,
         lag(sequence) over (partition by device_id order by ts) as prev_seq
  from measurements) t
where sequence - prev_seq > 1 order by ts"

# 3. The platform's own report of the same jumps
docker compose exec db psql -U starter -d starter -c \
 "select device_id, ts, detail from device_events where kind = 'gap' order by ts"
```

## Next steps

1. **Retention and scale**: partition `measurements` by day (or TimescaleDB with continuous aggregates), keep raw
   data for a short window and aggregated data beyond.
2. **Authentication and roles**, so acknowledgments carry a verified identity.
3. **Charts**: draw the min / max band, zoom, and detect time gaps (not only sequence gaps).
4. **Dockerfiles for the API and the web app**, so a single `docker compose up` runs everything.
5. **End-to-end tests** (Playwright) for the alarm and sound scenarios, and a test that kills the broker connection.
6. **Observability**: ingestion lag, redelivery count and reconciliation actions as metrics, with alerting.
7. **Horizontal scaling** of ingestion (MQTT 5 shared subscriptions), and an accessibility audit.