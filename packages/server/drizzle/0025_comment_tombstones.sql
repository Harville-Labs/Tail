ALTER TYPE "public"."sync_audit_kind" ADD VALUE 'comment.delete_refused' BEFORE 'milestone.deleted';--> statement-breakpoint
CREATE TABLE "comment_tombstones" (
	"integration_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"refused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_tombstones_integration_id_external_id_pk" PRIMARY KEY("integration_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "comment_tombstones" ADD CONSTRAINT "comment_tombstones_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;