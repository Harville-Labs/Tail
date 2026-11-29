-- GitHub now connects only through the Tail GitHub App. Integrations that authenticated with a
-- personal access token are removed; their issues stay in Tail, unlinked.
DELETE FROM "integrations" WHERE "provider" = 'github';
