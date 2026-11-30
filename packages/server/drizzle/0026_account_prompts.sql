CREATE TABLE "account_prompts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"dismissed_targets" text[] DEFAULT '{}' NOT NULL,
	"dismissed_at" timestamp with time zone,
	"issue_hint_dismissed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "github_apps" ADD COLUMN "manifest_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "github_apps" ADD COLUMN "callback_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_prompts" ADD CONSTRAINT "account_prompts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;