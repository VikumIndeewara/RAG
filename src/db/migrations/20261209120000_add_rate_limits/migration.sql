CREATE TABLE IF NOT EXISTS "rate_limit_events" (
  "id" text PRIMARY KEY NOT NULL,
  "action" text NOT NULL,
  "requester_key" text NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "rate_limit_events_action_requester_created_idx"
  ON "rate_limit_events" ("action", "requester_key", "created_at");
CREATE INDEX IF NOT EXISTS "rate_limit_events_created_at_idx"
  ON "rate_limit_events" ("created_at");

CREATE OR REPLACE FUNCTION consume_rate_limit(
  p_action text,
  p_requester_key text,
  p_max_requests integer,
  p_window_ms bigint,
  p_event_id text
) RETURNS TABLE (allowed boolean, retry_after_seconds integer)
LANGUAGE plpgsql
AS $$
DECLARE
  v_now timestamp := clock_timestamp()::timestamp;
  v_cutoff timestamp;
  v_total integer;
  v_oldest timestamp;
BEGIN
  v_cutoff := v_now - (p_window_ms * interval '1 millisecond');

  -- Serialize requests for the same action and requester so concurrent calls
  -- cannot exceed the configured maximum.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_action || ':' || p_requester_key, 0));

  DELETE FROM rate_limit_events WHERE created_at < v_cutoff;

  SELECT count(*), min(created_at)
    INTO v_total, v_oldest
    FROM rate_limit_events
    WHERE action = p_action
      AND requester_key = p_requester_key
      AND created_at >= v_cutoff;

  IF v_total >= p_max_requests THEN
    RETURN QUERY SELECT false,
      greatest(1, ceil(extract(epoch FROM (v_oldest + (p_window_ms * interval '1 millisecond') - clock_timestamp()::timestamp)))::integer);
    RETURN;
  END IF;

  INSERT INTO rate_limit_events (id, action, requester_key, created_at)
    VALUES (p_event_id, p_action, p_requester_key, v_now);

  RETURN QUERY SELECT true, 0;
END;
$$;
