CREATE TYPE "public"."account_verification" AS ENUM('github_oauth', 'gitlab_status', 'admin');--> statement-breakpoint
CREATE TABLE "account_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "provider" NOT NULL,
	"base_url" text NOT NULL,
	"login" text NOT NULL,
	"external_user_id" text,
	"verified_via" "account_verification" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_links_login_unique" UNIQUE("provider","base_url","login"),
	CONSTRAINT "account_links_user_unique" UNIQUE("user_id","provider","base_url")
);
--> statement-breakpoint
ALTER TABLE "external_links" ADD COLUMN "unmatched_assignees" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "account_links" ADD CONSTRAINT "account_links_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;