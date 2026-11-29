const PROVIDER_NAMES = { github: 'GitHub', gitlab: 'GitLab' } as const;

/** The import button's label for the providers a project syncs with, or null with none. */
export function importLabel(providers: readonly (keyof typeof PROVIDER_NAMES)[]): string | null {
  if (providers.length === 0) return null;
  if (providers.length > 1) return 'Import from a repository';
  return `Import from ${PROVIDER_NAMES[providers[0] ?? 'github']}`;
}

type ImportResult = {
  imported: readonly { name: string }[];
  skipped: readonly { path: string; reason: string }[];
  createdLabels: readonly string[];
  droppedLabels: readonly string[];
};

const list = (names: readonly string[]) => names.join(', ');

/** One plain sentence per outcome of an import, for the notice after it. */
export function importSummary(result: ImportResult): string[] {
  const n = result.imported.length;
  return [
    n === 0
      ? 'No templates were imported.'
      : `Imported ${n} ${n === 1 ? 'template' : 'templates'}: ${list(result.imported.map((t) => t.name))}.`,
    ...result.skipped.map((s) => `Skipped ${s.path}: ${s.reason}`),
    ...(result.createdLabels.length > 0 ? [`Created labels: ${list(result.createdLabels)}.`] : []),
    ...(result.droppedLabels.length > 0
      ? [`Left off labels the project doesn't have: ${list(result.droppedLabels)}.`]
      : []),
  ];
}
