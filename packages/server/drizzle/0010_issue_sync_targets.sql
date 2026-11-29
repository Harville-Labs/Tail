CREATE TABLE "issue_sync_targets" (
	"issue_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_sync_targets_issue_id_integration_id_pk" PRIMARY KEY("issue_id","integration_id")
);
--> statement-breakpoint
ALTER TABLE "issue_sync_targets" ADD CONSTRAINT "issue_sync_targets_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_sync_targets" ADD CONSTRAINT "issue_sync_targets_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;