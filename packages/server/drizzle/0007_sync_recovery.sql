CREATE TYPE "public"."import_scope" AS ENUM('open', 'since', 'all');--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "import_scope" "import_scope" DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "import_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "poll_cursor" jsonb;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "last_webhook_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "webhook_missed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "webhook_problem" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "webhook_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "rate_limit" jsonb;