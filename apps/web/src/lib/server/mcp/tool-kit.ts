import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { DueDate, Estimate } from '@tail/domain';
import { ServiceError, type ServiceErrorCode } from '@tail/server';
import { z } from 'zod';
import type { ToolOutput } from './format.ts';
import type { ToolContext } from './lookup.ts';

export const projectKey = z.string().min(2).max(10).describe('Project key, like TAIL.');
export const issueKey = z.string().min(3).max(24).describe('Issue key, like TAIL-12.');
export const statusName = z
  .string()
  .min(1)
  .max(64)
  .describe('A status name from list_statuses, like In progress.');
export const assignee = z
  .string()
  .min(1)
  .max(254)
  .describe('"me", "none", or a project member’s email or exact name.');
export const milestoneRef = z
  .string()
  .min(1)
  .max(255)
  .describe('A milestone title from list_milestones.');
export const cycleRef = z
  .union([z.literal('current'), z.number().int().positive()])
  .describe('"current" or a cycle number from list_cycles.');
export const labelName = z.string().min(1).max(50).describe('A label name from list_labels.');
export const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('A hex color like #6e56cf.');
export const labelDescription = z
  .string()
  .max(100)
  .describe('What the label means, up to 100 characters.');
export const limit = z.number().int().min(1).max(100).default(20);

export const planning = {
  milestone: milestoneRef.nullable().optional().describe('A milestone title; null removes it.'),
  due_date: DueDate.nullable().optional().describe('A date like 2026-12-01; null removes it.'),
  estimate: Estimate.nullable().optional().describe('Whole points, 0 to 1000; null removes it.'),
  cycle: cycleRef
    .nullable()
    .optional()
    .describe('"current" or a cycle number from list_cycles; null takes it out of its cycle.'),
};

export function planningInput(args: {
  milestone?: string | null | undefined;
  due_date?: string | null | undefined;
  estimate?: number | null | undefined;
  cycle?: 'current' | number | null | undefined;
}) {
  return {
    milestone: args.milestone,
    dueDate: args.due_date,
    estimate: args.estimate,
    cycle: args.cycle,
  };
}

export const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const ADD: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
export const CHANGE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const OVERWRITE: ToolAnnotations = {
  ...CHANGE,
  destructiveHint: true,
  idempotentHint: false,
};
export const REMOVE: ToolAnnotations = { ...CHANGE, destructiveHint: true };

const ERROR_LABELS: Record<ServiceErrorCode, string> = {
  not_found: 'Not found',
  forbidden: 'Not allowed',
  conflict: 'Conflict',
  invalid: 'Invalid input',
  payload_too_large: 'Too large',
  rate_limited: 'Too many requests',
};

const ERROR_HINTS: Partial<Record<ServiceErrorCode, string>> = {
  not_found: 'list_projects shows the projects you can read.',
  forbidden: 'list_projects shows your role in each project.',
};

/** A ServiceError as a tool error the model can act on: a labeled message and the error code. */
export function toolError(error: ServiceError): CallToolResult {
  const hint = ERROR_HINTS[error.code];
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `${ERROR_LABELS[error.code]}: ${error.message}${hint ? ` ${hint}` : ''}`,
      },
    ],
    structuredContent: { error: { code: error.code, message: error.message } },
  };
}

export async function respond(work: () => Promise<ToolOutput>): Promise<CallToolResult> {
  try {
    const { text, data } = await work();
    return { content: [{ type: 'text', text }], structuredContent: data };
  } catch (caught) {
    if (caught instanceof ServiceError) return toolError(caught);
    throw caught;
  }
}

/** Whether the token may change things; tools that only change things are hidden otherwise. */
export function canWrite(ctx: ToolContext): boolean {
  return ctx.actor.scopes.includes('write');
}
