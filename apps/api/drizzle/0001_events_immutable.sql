-- Events are immutable (D04, D05, I01). UPDATE and TRUNCATE are always rejected.
-- DELETE is rejected too, except for the group purge of D27 and O3: the purge transaction runs
-- SET LOCAL balance.purge_group_id = '<group id>' and then deletes the group row, whose
-- ON DELETE CASCADE removes only that group's events.
CREATE FUNCTION "events_reject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.group_id::text = coalesce(current_setting('balance.purge_group_id', true), '') THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'events are immutable: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "events_immutable_row"
  BEFORE UPDATE OR DELETE ON "events"
  FOR EACH ROW EXECUTE FUNCTION "events_reject_change"();
--> statement-breakpoint
CREATE TRIGGER "events_immutable_truncate"
  BEFORE TRUNCATE ON "events"
  FOR EACH STATEMENT EXECUTE FUNCTION "events_reject_change"();
