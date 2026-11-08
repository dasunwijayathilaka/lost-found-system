-- Project 9 — Lost & Found: initial schema.
-- Domain invariants enforced here as well as in the API:
--   * one pending claim per item (partial unique index)
--   * one claim per member per item, ever (unique pair)
--   * approved/rejected claims must carry a decision note (CHECK)
--   * exactly one trail root per event row (CHECK)

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  role          text NOT NULL CHECK (role IN ('member','staff','admin')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE lost_reports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  description        text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  category           text NOT NULL
                       CHECK (category IN ('keys','phone','wallet','bag','laptop','document','clothing','jewelry','other')),
  location_last_seen text NOT NULL CHECK (char_length(location_last_seen) BETWEEN 2 AND 200),
  lost_on            date NOT NULL,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lost_reports_reporter_idx ON lost_reports(reporter_id, status);
CREATE INDEX lost_reports_status_idx ON lost_reports(status);
CREATE INDEX lost_reports_category_idx ON lost_reports(category);

CREATE TABLE found_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finder_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  description     text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  category        text NOT NULL
                    CHECK (category IN ('keys','phone','wallet','bag','laptop','document','clothing','jewelry','other')),
  location_found  text NOT NULL CHECK (char_length(location_found) BETWEEN 2 AND 200),
  found_on        date NOT NULL,
  status          text NOT NULL DEFAULT 'available' CHECK (status IN ('available','claimed','returned')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX found_items_status_idx ON found_items(status, found_on DESC);
CREATE INDEX found_items_category_idx ON found_items(category);
CREATE INDEX found_items_finder_idx ON found_items(finder_id);

CREATE TABLE claims (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id       uuid NOT NULL REFERENCES found_items(id) ON DELETE CASCADE,
  claimant_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lost_report_id uuid REFERENCES lost_reports(id) ON DELETE SET NULL,
  message       text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 1000),
  status        text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','approved','rejected','withdrawn')),
  decision_note text,
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT claims_unique_pair UNIQUE (item_id, claimant_id),
  CONSTRAINT claims_decided_needs_note CHECK (
    (status IN ('approved','rejected')
      AND decision_note IS NOT NULL
      AND char_length(decision_note) BETWEEN 3 AND 1000
      AND decided_at IS NOT NULL)
    OR status IN ('pending','withdrawn')
  )
);
-- The desk holds exactly one claim while it investigates: a second concurrent
-- claim loses at the index, not at application-level luck.
CREATE UNIQUE INDEX claims_one_pending_per_item ON claims(item_id) WHERE status = 'pending';
CREATE INDEX claims_claimant_idx ON claims(claimant_id, status);
CREATE INDEX claims_item_idx ON claims(item_id, status);

CREATE TABLE events (
  id         bigserial PRIMARY KEY,
  item_id    uuid REFERENCES found_items(id) ON DELETE CASCADE,
  report_id  uuid REFERENCES lost_reports(id) ON DELETE CASCADE,
  claim_id   uuid REFERENCES claims(id) ON DELETE CASCADE,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  type       text NOT NULL
               CHECK (type IN ('created','status_changed','claim_submitted',
                               'claim_approved','claim_rejected','claim_withdrawn')),
  from_value text,
  to_value   text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_one_root CHECK (num_nonnulls(item_id, report_id) = 1)
);
CREATE INDEX events_item_idx ON events(item_id, created_at);
CREATE INDEX events_report_idx ON events(report_id, created_at);
CREATE INDEX events_claim_idx ON events(claim_id, created_at);
