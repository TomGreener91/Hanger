export type ServiceType =
  | 'figma'
  | 'azure-devops'
  | 'github'
  | 'jira'
  | 'confluence'
  | 'storybook'
  | 'notion'
  | 'slack'
  | 'default';

export interface ServiceGuideItem {
  id: ServiceType;
  name: string;
  sampleUrl: string;
  triggers: string[];
  description: string;
  suggestedCategory: string;
}

export const BOOKMARK_SERVICE_GUIDE: ServiceGuideItem[] = [
  {
    id: 'figma',
    name: 'Figma',
    sampleUrl: 'https://figma.com/design/...',
    triggers: ['figma.com', 'title contains "figma"'],
    description: 'Design files, prototypes & component specs',
    suggestedCategory: 'Design & Specs',
  },
  {
    id: 'azure-devops',
    name: 'Azure DevOps',
    sampleUrl: 'https://dev.azure.com/org/project',
    triggers: ['dev.azure.com', 'visualstudio.com', 'devops', 'boards'],
    description: 'Sprint boards, pipelines & git repos',
    suggestedCategory: 'DevOps & Boards',
  },
  {
    id: 'default',
    name: 'Generic / Web',
    sampleUrl: 'https://example.com',
    triggers: ['Any standard web URL'],
    description: 'Web globe icon for general external tools',
    suggestedCategory: 'Documentation',
  },
  {
    id: 'github',
    name: 'GitHub',
    sampleUrl: 'https://github.com/org/repo',
    triggers: ['github.com', 'title contains "github"'],
    description: 'Repositories, pull requests & releases',
    suggestedCategory: 'Repositories',
  },
  {
    id: 'jira',
    name: 'Jira',
    sampleUrl: 'https://your-org.atlassian.net/jira/...',
    triggers: ['jira', 'atlassian.net (non-wiki)'],
    description: 'Epics, sprint tickets & backlogs',
    suggestedCategory: 'DevOps & Boards',
  },
  {
    id: 'confluence',
    name: 'Confluence',
    sampleUrl: 'https://your-org.atlassian.net/wiki/...',
    triggers: ['confluence', 'wiki', 'atlassian.net/wiki'],
    description: 'Team documentation & architecture wikis',
    suggestedCategory: 'Documentation',
  },
  {
    id: 'notion',
    name: 'Notion',
    sampleUrl: 'https://notion.so/workspace/...',
    triggers: ['notion.so', 'notion.site', 'notion in title'],
    description: 'Notes, project hubs & specs',
    suggestedCategory: 'Documentation',
  },
  {
    id: 'storybook',
    name: 'Storybook',
    sampleUrl: 'https://storybook.example.com',
    triggers: ['storybook', 'chromatic.com'],
    description: 'UI component catalog & live sandboxes',
    suggestedCategory: 'Design & Specs',
  },
  {
    id: 'slack',
    name: 'Slack',
    sampleUrl: 'https://app.slack.com/client/...',
    triggers: ['slack.com', 'slack in title'],
    description: 'Project channels & team alerts',
    suggestedCategory: 'Environments',
  },
];

/** Determine the service type from a URL or title string. */
export function detectBookmarkService(url = '', title = ''): ServiceType {
  const u = url.toLowerCase();
  const t = title.toLowerCase();
  const has = (...needles: string[]) => needles.some((n) => u.includes(n) || t.includes(n));

  if (has('figma.com', 'figma')) return 'figma';
  if (
    u.includes('dev.azure.com') ||
    u.includes('visualstudio.com') ||
    t.includes('devops') ||
    t.includes('boards')
  ) {
    return 'azure-devops';
  }
  if (has('github.com', 'github')) return 'github';
  if (has('jira') || (u.includes('atlassian.net') && !u.includes('wiki'))) return 'jira';
  if (has('confluence', 'wiki') || u.includes('atlassian.net/wiki')) return 'confluence';
  if (has('storybook') || u.includes('chromatic.com')) return 'storybook';
  if (has('notion.so', 'notion.site', 'notion')) return 'notion';
  if (has('slack.com', 'slack')) return 'slack';
  return 'default';
}
