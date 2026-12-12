CREATE TABLE IF NOT EXISTS measurements (
  device_id   text        NOT NULL,
  patient_id  text        NOT NULL,
  sequence    integer     NOT NULL,
  ts          timestamptz NOT NULL,
  scenario    text        NOT NULL,
  spo2        real,
  temperature real,
  -- The primary key is the idempotence key: a redelivered message is a no-op.
  PRIMARY KEY (device_id, sequence, ts)
);
CREATE INDEX IF NOT EXISTS measurements_device_ts_idx
  ON measurements (device_id, ts DESC);

CREATE TABLE IF NOT EXISTS alarms (
  alert_id      uuid PRIMARY KEY,
  device_id     text        NOT NULL,
  patient_id    text        NOT NULL,
  type          text        NOT NULL,
  severity      text        NOT NULL,
  parameter     text        NOT NULL,
  operator      text,
  threshold     real,
  message       text        NOT NULL,
  raised_at     timestamptz,
  raised_value  real,
  cleared_at    timestamptz,
  cleared_value real
);
CREATE INDEX IF NOT EXISTS alarms_device_raised_idx
  ON alarms (device_id, raised_at DESC);

CREATE TABLE IF NOT EXISTS alarm_acknowledgments (
  id              serial PRIMARY KEY,
  alert_id        uuid        NOT NULL REFERENCES alarms (alert_id),
  acknowledged_by text        NOT NULL,
  reason          text        NOT NULL,
  comment         text,
  acknowledged_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE alarms ADD COLUMN IF NOT EXISTS reconciled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS device_events (
  id        bigserial   PRIMARY KEY,
  device_id text        NOT NULL,
  ts        timestamptz NOT NULL DEFAULT now(),
  kind      text        NOT NULL,
  detail    jsonb       NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS device_events_device_ts_idx ON device_events (device_id, ts DESC);

CREATE UNIQUE INDEX IF NOT EXISTS device_events_gap_uniq ON device_events (device_id, ts) WHERE kind = 'gap';
