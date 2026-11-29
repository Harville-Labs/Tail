DROP INDEX "issues_project_status_idx";--> statement-breakpoint
ALTER TABLE "issues" ALTER COLUMN "status_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "issues_project_status_idx" ON "issues" USING btree ("project_id","status_id");--> statement-breakpoint
ALTER TABLE "issues" DROP COLUMN "status";--> statement-breakpoint
DROP TYPE "public"."issue_status";