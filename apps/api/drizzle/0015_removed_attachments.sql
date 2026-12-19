-- Removed attachments (fable review S6): a removed file is no longer served, and the worker deletes
-- it once it has been removed for the fixed retention time. `removed_at` is set while the
-- attachment is removed. The backfill marks the files that are removed now: the newest event of the
-- attachment is `attachment.removed`, or a chain of `entity.rolled_back` ends at one. They count
-- from this migration, so a rollback keeps the full window.
ALTER TABLE "attachment_objects" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "attachment_objects_removed_at_idx" ON "attachment_objects" USING btree ("removed_at") WHERE "attachment_objects"."removed_at" is not null;--> statement-breakpoint
WITH RECURSIVE "chain" AS (
  SELECT "last"."group_id", "last"."entity_id", "last"."type", "last"."payload"
  FROM (
    SELECT DISTINCT ON ("group_id", "entity_id") "group_id", "entity_id", "type", "payload"
    FROM "events"
    WHERE "entity_type" = 'attachment'
    ORDER BY "group_id", "entity_id", "seq" DESC
  ) AS "last"
  UNION ALL
  SELECT "e"."group_id", "e"."entity_id", "e"."type", "e"."payload"
  FROM "chain" AS "c"
  JOIN "events" AS "e"
    ON "e"."group_id" = "c"."group_id"
    AND "e"."entity_id" = "c"."entity_id"
    AND "e"."id"::text = "c"."payload"->>'target_event_id'
  WHERE "c"."type" = 'entity.rolled_back'
)
UPDATE "attachment_objects" AS "a"
SET "removed_at" = now()
FROM "chain" AS "c"
WHERE "c"."type" = 'attachment.removed'
  AND "a"."group_id" = "c"."group_id"
  AND "a"."attachment_id" = "c"."entity_id";