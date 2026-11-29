import type { Source } from '@tail/domain';

export type OriginIssue = {
  source: Source;
  reporter: { name: string } | null;
  reporterEmail: string | null;
};

export type OriginLink = {
  provider: 'github' | 'gitlab';
  kind: string;
  repo: string;
  externalNumber: number | null;
  externalUrl: string;
};

/** The header's "who opened this" text, and the external issue it came from when imported. */
export type Origin = { text: string; link: { label: string; url: string } | null };

const PROVIDERS = { github: 'GitHub', gitlab: 'GitLab' } as const;

const VIA: Record<Exclude<Source, 'github' | 'gitlab' | 'intake'>, string> = {
  web: '',
  api: ' through the API',
  mcp: ' through MCP',
  slack: ' from Slack',
  discord: ' from Discord',
};

export function describeOrigin(issue: OriginIssue, links: readonly OriginLink[]): Origin {
  switch (issue.source) {
    case 'github':
    case 'gitlab': {
      const provider = PROVIDERS[issue.source];
      const link = links.find((l) => l.kind === 'issue' && l.provider === issue.source);
      if (!link) return { text: `Imported from ${provider}`, link: null };
      const label =
        link.externalNumber === null ? link.repo : `${link.repo}#${link.externalNumber}`;
      return { text: `Imported from ${provider} issue`, link: { label, url: link.externalUrl } };
    }
    case 'intake':
      return {
        text: issue.reporterEmail
          ? `${issue.reporterEmail} sent this through a feedback form`
          : 'Sent through a feedback form',
        link: null,
      };
    default:
      return {
        text: `${issue.reporter?.name ?? 'A former member'} opened this${VIA[issue.source]}`,
        link: null,
      };
  }
}
