-- PIN grants are keyed by (group_id, grant_hash), not by device ID (M2-14 review R4, R7): an unlock
-- adds its own grant and cannot replace the grant of another device. "id" orders the rows, so the
-- oldest grant is dropped first at the cap (R5). Existing grants keep working.
DROP INDEX "pin_grants_grant_hash_key";--> statement-breakpoint
ALTER TABLE "pin_grants" ADD COLUMN "id" bigint NOT NULL GENERATED ALWAYS AS IDENTITY (sequence name "pin_grants_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1);--> statement-breakpoint
CREATE INDEX "pin_grants_group_id_id_idx" ON "pin_grants" USING btree ("group_id","id");--> statement-breakpoint
ALTER TABLE "pin_grants" DROP CONSTRAINT "pin_grants_pkey";
--> statement-breakpoint
ALTER TABLE "pin_grants" ADD CONSTRAINT "pin_grants_pkey" PRIMARY KEY("group_id","grant_hash");