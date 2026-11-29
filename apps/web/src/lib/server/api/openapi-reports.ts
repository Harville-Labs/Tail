import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { errors, ok, READ } from './openapi-helpers.ts';
import { Report, ReportParam, ReportQuery } from './report-schemas.ts';

/** Reports: one route serves every report. */
export const reportPaths = {
  '/api/v1/projects/{key}/reports/{report}': {
    get: {
      operationId: 'getReport',
      summary: 'Get a report’s series, with units and a plain summary',
      description:
        'Reports: `burndown`, `milestone`, `throughput`, `cycle-time`, `flow`, and `intake`. Each takes the query fields that apply to it; burndown refuses label, type, and assignee filters.',
      requestParams: { path: ReportParam, query: ReportQuery },
      responses: { ...ok(Report), ...errors(...READ, '422') },
    },
  },
} satisfies ZodOpenApiPathsObject;
