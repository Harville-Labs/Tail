CREATE TYPE "public"."pull_request_state" AS ENUM('open', 'draft', 'merged', 'closed');--> statement-breakpoint
ALTER TYPE "public"."external_link_kind" ADD VALUE 'pull_request';--> statement-breakpoint
ALTER TABLE "external_links" DROP CONSTRAINT "external_links_external_unique";--> statement-breakpoint
ALTER TABLE "external_links" DROP CONSTRAINT "external_links_issue_unique";--> statement-breakpoint
ALTER TABLE "external_links" DROP CONSTRAINT "external_links_target_check";--> statement-breakpoint
ALTER TABLE "external_links" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "external_links" ADD COLUMN "pull_request_state" "pull_request_state";--> statement-breakpoint
ALTER TABLE "external_links" ADD COLUMN "closes_issue" boolean;--> statement-breakpoint
CREATE UNIQUE INDEX "external_links_external_unique" ON "external_links" USING btree ("integration_id","kind","external_id") WHERE "external_links"."pull_request_state" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "external_links_pull_request_unique" ON "external_links" USING btree ("integration_id","external_id","issue_id") WHERE "external_links"."pull_request_state" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "external_links_issue_unique" ON "external_links" USING btree ("integration_id","issue_id") WHERE "external_links"."kind" = 'issue';--> statement-breakpoint
ALTER TABLE "external_links" ADD CONSTRAINT "external_links_target_check" CHECK (("external_links"."kind" = 'issue' and "external_links"."issue_id" is not null and "external_links"."comment_id" is null and "external_links"."pull_request_state" is null) or ("external_links"."kind" = 'comment' and "external_links"."comment_id" is not null and "external_links"."issue_id" is null and "external_links"."pull_request_state" is null) or ("external_links"."kind" not in ('issue', 'comment') and "external_links"."issue_id" is not null and "external_links"."comment_id" is null and "external_links"."pull_request_state" is not null and "external_links"."title" is not null and "external_links"."closes_issue" is not null));