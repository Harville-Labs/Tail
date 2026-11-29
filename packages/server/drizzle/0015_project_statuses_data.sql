-- Seeds each project's default statuses and points every issue at the one its old status names.
INSERT INTO "project_statuses" ("project_id", "name", "category", "color", "position")
SELECT "projects"."id", d."name", d."category"::"status_category", d."color", 0
FROM "projects"
CROSS JOIN (VALUES
	('Triage', 'triage', '#e5a50a'),
	('Backlog', 'backlog', '#8b8d98'),
	('Todo', 'unstarted', '#8b8d98'),
	('In progress', 'started', '#6e56cf'),
	('In review', 'review', '#12a594'),
	('Done', 'completed', '#30a46c'),
	('Canceled', 'canceled', '#8b8d98')
) AS d("name", "category", "color");--> statement-breakpoint
UPDATE "issues" SET "status_id" = "project_statuses"."id"
FROM "project_statuses"
WHERE "project_statuses"."project_id" = "issues"."project_id"
	AND "project_statuses"."category" = (CASE "issues"."status"
		WHEN 'triage' THEN 'triage'
		WHEN 'backlog' THEN 'backlog'
		WHEN 'todo' THEN 'unstarted'
		WHEN 'in_progress' THEN 'started'
		WHEN 'in_review' THEN 'review'
		WHEN 'done' THEN 'completed'
		WHEN 'canceled' THEN 'canceled'
	END)::"status_category";
