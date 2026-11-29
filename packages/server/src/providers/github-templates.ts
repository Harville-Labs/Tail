import type { Octokit } from '@octokit/rest';
import { z } from 'zod';
import { call, parse } from './github-client.ts';
import type { TemplateFile } from './issue-template-files.ts';
import { ProviderError } from './types.ts';

export const TEMPLATE_FOLDER = '.github/ISSUE_TEMPLATE';

/** Larger files are skipped: a template is a page of text, and the API inlines files up to 1 MB. */
const MAX_TEMPLATE_BYTES = 64 * 1024;

const CONTENTS_FORBIDDEN =
  "GitHub refused to show the repository's files (HTTP 403). Accept the Tail GitHub App's Contents read permission on GitHub to import issue templates.";

const Entry = z.object({ type: z.string(), name: z.string(), path: z.string(), size: z.number() });
const File = z.object({ content: z.string(), encoding: z.string() });

const isTemplate = (name: string) => /\.(md|ya?ml)$/i.test(name) && !/^config\.ya?ml$/i.test(name);

async function contents(octokit: Octokit, owner: string, repo: string, path: string) {
  try {
    const { data } = await call(
      () => octokit.rest.repos.getContent({ owner, repo, path }),
      CONTENTS_FORBIDDEN,
    );
    return data as unknown;
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'not_found') return null;
    throw error;
  }
}

/**
 * The Markdown templates and issue forms in `.github/ISSUE_TEMPLATE`, through the contents API
 * (https://docs.github.com/en/rest/repos/contents), which needs the app's Contents read
 * permission. `config.yml` configures GitHub's chooser and is not a template.
 */
export async function listGitHubTemplateFiles(
  octokit: Octokit,
  owner: string,
  repo: string,
): Promise<TemplateFile[]> {
  const listing = await contents(octokit, owner, repo, TEMPLATE_FOLDER);
  if (!Array.isArray(listing)) return [];
  const entries = listing
    .map((item) => parse(Entry, item))
    .filter((e) => e.type === 'file' && isTemplate(e.name) && e.size <= MAX_TEMPLATE_BYTES)
    .sort((a, b) => a.name.localeCompare(b.name));
  const files: TemplateFile[] = [];
  for (const entry of entries) {
    const data = await contents(octokit, owner, repo, entry.path);
    if (data === null) continue;
    const file = parse(File, data);
    if (file.encoding !== 'base64') continue;
    files.push({ path: entry.path, text: Buffer.from(file.content, 'base64').toString('utf8') });
  }
  return files;
}
