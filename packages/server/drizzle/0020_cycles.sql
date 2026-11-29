CREATE TABLE "cycle_days" (
	"cycle_id" uuid NOT NULL,
	"date" date NOT NULL,
	"scope_issues" integer NOT NULL,
	"scope_points" integer,
	"completed_issues" integer NOT NULL,
	"completed_points" integer,
	CONSTRAINT "cycle_days_cycle_id_date_pk" PRIMARY KEY("cycle_id","date")
);
--> statement-breakpoint
CREATE TABLE "cycle_settings" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"length_weeks" integer DEFAULT 2 NOT NULL,
	"start_weekday" integer DEFAULT 1 NOT NULL,
	"upcoming" integer DEFAULT 2 NOT NULL,
	"cooldown_days" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycle_settings_length_check" CHECK ("cycle_settings"."length_weeks" between 1 and 4),
	CONSTRAINT "cycle_settings_weekday_check" CHECK ("cycle_settings"."start_weekday" between 1 and 7),
	CONSTRAINT "cycle_settings_upcoming_check" CHECK ("cycle_settings"."upcoming" between 1 and 6),
	CONSTRAINT "cycle_settings_cooldown_check" CHECK ("cycle_settings"."cooldown_days" between 0 and 14)
);
--> statement-breakpoint
CREATE TABLE "cycle_start_issues" (
	"cycle_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	CONSTRAINT "cycle_start_issues_cycle_id_issue_id_pk" PRIMARY KEY("cycle_id","issue_id")
);
--> statement-breakpoint
CREATE TABLE "cycles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"scope_recorded_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"stats" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycles_project_number_unique" UNIQUE("project_id","number"),
	CONSTRAINT "cycles_dates_check" CHECK ("cycles"."start_date" <= "cycles"."end_date")
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "cycle_id" uuid;--> statement-breakpoint
ALTER TABLE "cycle_days" ADD CONSTRAINT "cycle_days_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_settings" ADD CONSTRAINT "cycle_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_start_issues" ADD CONSTRAINT "cycle_start_issues_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_start_issues" ADD CONSTRAINT "cycle_start_issues_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issues_cycle_idx" ON "issues" USING btree ("cycle_id");