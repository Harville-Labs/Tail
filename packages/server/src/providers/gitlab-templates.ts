import { z } from 'zod';
import type { gitlabApi } from './gitlab-api.ts';
import { parse } from './gitlab-records.ts';
import type { TemplateFile } from './issue-template-files.ts';
import { ProviderError } from './types.ts';

export const TEMPLATE_FOLDER = '.gitlab/issue_templates';

const MAX_TEMPLATE_BYTES = 64 * 1024;

const FILES_FORBIDDEN =
  "GitLab refused to show the repository's files (HTTP 403). Check that the token has the api or read_repository scope and at least the Reporter role, then try again.";

const Entry = z.object({ type: z.string(), name: z.string(), path: z.string() });
const File = z.object({ content: z.string(), encoding: z.string(), size: z.number() });

async function orNull<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'not_found') return null;
    throw error;
  }
}

/**
 * The Markdown templates in `.gitlab/issue_templates` on the default branch, through the
 * repository tree and files APIs (https://docs.gitlab.com/api/repository_files/).
 */
export async function listGitLabTemplateFiles(
  api: ReturnType<typeof gitlabApi>,
): Promise<TemplateFile[]> {
  const listing = await orNull(async () => {
    const entries: z.infer<typeof Entry>[] = [];
    for await (const page of api.pages(
      '/repository/tree',
      { path: TEMPLATE_FOLDER },
      FILES_FORBIDDEN,
    )) {
      entries.push(...page.map((item) => parse(Entry, item)));
    }
    return entries;
  });
  if (!listing) return [];
  const files: TemplateFile[] = [];
  const markdown = listing
    .filter((e) => e.type === 'blob' && /\.md$/i.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of markdown) {
    const response = await orNull(() =>
      api.get(`/repository/files/${encodeURIComponent(entry.path)}`, {
        query: { ref: 'HEAD' },
        forbidden: FILES_FORBIDDEN,
      }),
    );
    if (!response) continue;
    const file = parse(File, response.data);
    if (file.encoding !== 'base64' || file.size > MAX_TEMPLATE_BYTES) continue;
    files.push({ path: entry.path, text: Buffer.from(file.content, 'base64').toString('utf8') });
  }
  return files;
}
