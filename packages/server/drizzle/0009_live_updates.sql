CREATE TABLE "pull_on_open" (
	"external_link_id" uuid PRIMARY KEY NOT NULL,
	"requested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_author" jsonb;--> statement-breakpoint
ALTER TABLE "pull_on_open" ADD CONSTRAINT "pull_on_open_external_link_id_external_links_id_fk" FOREIGN KEY ("external_link_id") REFERENCES "public"."external_links"("id") ON DELETE cascade ON UPDATE no action;