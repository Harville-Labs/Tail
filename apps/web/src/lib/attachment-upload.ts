export const ATTACHMENT_ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
  'application/zip',
  'image/svg+xml',
  '.txt',
  '.log',
  '.json',
  '.csv',
].join(',');

export type Uploaded = { markdown: string };

/** Inserts `snippet` at the cursor on a line of its own, and returns the text and where the cursor goes. */
export function insertOnOwnLine(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  snippet: string,
): { text: string; cursor: number } {
  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);
  const lead = before === '' || before.endsWith('\n') ? '' : '\n';
  const trail = after.startsWith('\n') ? '' : '\n';
  const inserted = `${lead}${snippet}${trail}`;
  return { text: before + inserted + after, cursor: before.length + inserted.length };
}

/** Sends one file to the signed-in upload endpoint and returns the Markdown that shows it. */
export async function uploadAttachment(
  projectKey: string,
  file: File,
  fetcher: typeof fetch = fetch,
): Promise<Uploaded> {
  const name = file.name || 'pasted-file';
  const response = await fetcher(
    `/projects/${encodeURIComponent(projectKey)}/attachments?filename=${encodeURIComponent(name)}`,
    { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } },
  );
  const body = (await response.json().catch(() => null)) as {
    markdown?: string;
    error?: { message?: string };
  } | null;
  if (!response.ok || typeof body?.markdown !== 'string') {
    throw new Error(body?.error?.message ?? `The upload failed with status ${response.status}.`);
  }
  return { markdown: body.markdown };
}
