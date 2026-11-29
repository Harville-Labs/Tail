CREATE TYPE "public"."sync_audit_kind" AS ENUM('issue.deleted', 'issue.transferred', 'issue.delete_refused', 'milestone.deleted', 'label.deleted');--> statement-breakpoint
CREATE TABLE "label_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"integration_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"base_snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_links_label_unique" UNIQUE("integration_id","label_id"),
	CONSTRAINT "label_links_external_unique" UNIQUE("integration_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "sync_audit" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"integration_id" uuid,
	"kind" "sync_audit_kind" NOT NULL,
	"subject" text NOT NULL,
	"external_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "label_links" ADD CONSTRAINT "label_links_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "label_links" ADD CONSTRAINT "label_links_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_audit" ADD CONSTRAINT "sync_audit_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_audit" ADD CONSTRAINT "sync_audit_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_audit_integration_idx" ON "sync_audit" USING btree ("integration_id","created_at");