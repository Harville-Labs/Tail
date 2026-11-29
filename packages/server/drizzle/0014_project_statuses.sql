CREATE TYPE "public"."status_category" AS ENUM('triage', 'backlog', 'unstarted', 'started', 'review', 'completed', 'canceled');--> statement-breakpoint
CREATE TABLE "project_statuses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" "status_category" NOT NULL,
	"color" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_statuses_project_id_unique" UNIQUE("project_id","id")
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "status_id" uuid;--> statement-breakpoint
ALTER TABLE "project_statuses" ADD CONSTRAINT "project_statuses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_statuses_project_name_unique" ON "project_statuses" USING btree ("project_id",lower("name"));--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_status_fk" FOREIGN KEY ("project_id","status_id") REFERENCES "public"."project_statuses"("project_id","id") ON DELETE no action ON UPDATE no action;