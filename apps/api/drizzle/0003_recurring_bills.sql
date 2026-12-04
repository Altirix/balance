CREATE TABLE "recurring_bills" (
	"group_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"next_due" date,
	"paused" boolean NOT NULL,
	"deleted" boolean NOT NULL,
	CONSTRAINT "recurring_bills_pkey" PRIMARY KEY("group_id","id")
);
--> statement-breakpoint
CREATE TABLE "recurring_occurrences" (
	"group_id" uuid NOT NULL,
	"recurring_bill_id" uuid NOT NULL,
	"occurrence_date" date NOT NULL,
	"expense_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "recurring_occurrences_pkey" PRIMARY KEY("group_id","recurring_bill_id","occurrence_date")
);
--> statement-breakpoint
ALTER TABLE "recurring_bills" ADD CONSTRAINT "recurring_bills_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_occurrences" ADD CONSTRAINT "recurring_occurrences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recurring_bills_due_idx" ON "recurring_bills" USING btree ("next_due","group_id","id") WHERE not "recurring_bills"."paused" and not "recurring_bills"."deleted" and "recurring_bills"."next_due" is not null;