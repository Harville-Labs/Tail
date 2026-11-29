CREATE TABLE "issue_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"title_prefix" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"type" "issue_type",
	"priority" "issue_priority",
	"label_ids" uuid[] DEFAULT '{}' NOT NULL,
	"status_id" uuid,
	"position" integer NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_templates" ADD CONSTRAINT "issue_templates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_templates" ADD CONSTRAINT "issue_templates_status_id_project_statuses_id_fk" FOREIGN KEY ("status_id") REFERENCES "public"."project_statuses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_templates_project_name_unique" ON "issue_templates" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "issue_templates_project_position_idx" ON "issue_templates" USING btree ("project_id","position");--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_template_id_issue_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."issue_templates"("id") ON DELETE set null ON UPDATE no action;