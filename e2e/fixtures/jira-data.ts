/**
 * Anonymized sample payloads for the Jira editor tab tests.
 */
import {
  defaultViewState,
  type CollectionPayload,
  type IssueDetails,
  type IssueRow,
  type IssueSnapshot,
  type PersonalMeta,
  type SearchState,
} from '../../src/shared/types';

/** Fixed sync time used by all payloads. */
export const SYNC_AT = '2026-03-10T09:05:00.000Z';

/** Container IDs used by the sample data. */
export const LIST_TODAY = 'list-today';
export const LIST_LATER = 'list-later';
export const LIST_PAYMENTS = 'list-payments';

function snapshot(id: string, key: string, fields: Partial<IssueSnapshot> = {}): IssueSnapshot {
  return {
    id,
    key,
    summary: `Summary of ${key}`,
    status: 'To Do',
    statusCategory: 'new',
    priority: 'Medium',
    assignee: { displayName: 'Ada Example' },
    reporter: { displayName: 'Grace Sample' },
    issueType: 'Task',
    projectKey: key.split('-')[0],
    projectName: key.startsWith('ALPHA') ? 'Alpha Project' : 'Beta Project',
    updated: '2026-03-09T12:00:00.000Z',
    fetchedAt: SYNC_AT,
    ...fields,
  };
}

/** Builds one row in the "Today" list. */
export function row(
  id: string,
  key: string,
  fields: Partial<IssueSnapshot> = {},
  meta: PersonalMeta = {},
  source: string | undefined = LIST_TODAY
): IssueRow {
  return {
    issue: snapshot(id, key, fields),
    meta,
    placements: source
      ? [
          {
            containerId: source,
            path: `Work / ${source === LIST_TODAY ? 'Today' : 'Later'}`,
            name: source === LIST_TODAY ? 'Today' : 'Later',
          },
        ]
      : [],
    ...(source ? { sourceContainerId: source } : {}),
  };
}

/** Adds the "Payments" placement to a row. */
function alsoInPayments(item: IssueRow): IssueRow {
  return {
    ...item,
    placements: [
      ...item.placements,
      { containerId: LIST_PAYMENTS, path: 'Work / Payments', name: 'Payments' },
    ],
  };
}

/** Rows of the "Today" list in manual order. BETA-7 and BETA-8 are also in "Payments". */
export function todayRows(): IssueRow[] {
  return [
    row(
      '10001',
      'ALPHA-1',
      {
        summary: 'Fix login timeout',
        status: 'In Progress',
        statusCategory: 'indeterminate',
        priority: 'Medium',
      },
      { personalPriority: 'P0' }
    ),
    row(
      '10002',
      'ALPHA-2',
      { summary: 'Write release notes', priority: 'High' },
      { personalPriority: 'P1' }
    ),
    row('10003', 'ALPHA-3', {
      summary: 'Sort old builds',
      status: 'Done',
      statusCategory: 'done',
      priority: 'Low',
    }),
    alsoInPayments(
      row(
        '20007',
        'BETA-7',
        {
          summary: 'Payment retry review',
          status: 'In Review',
          statusCategory: 'indeterminate',
          assignee: undefined,
          priority: 'Medium',
        },
        { personalPriority: 'P2' }
      )
    ),
    alsoInPayments(row('20008', 'BETA-8', { summary: 'Payment webhook docs', priority: 'Low' })),
  ];
}

/** A list collection payload. */
export function listPayload(overrides: Partial<CollectionPayload> = {}): CollectionPayload {
  const rows = todayRows();
  return {
    id: `container:${LIST_TODAY}`,
    title: 'Work / Today',
    kind: 'list',
    selectedLists: [LIST_TODAY],
    listFacets: [{ containerId: LIST_PAYMENTS, path: 'Work / Payments', count: 2 }],
    manualOrder: true,
    acceptsDrops: true,
    rows,
    complete: true,
    board: [
      {
        id: LIST_TODAY,
        title: 'Today',
        issueIds: rows.map((item) => item.issue.id),
        droppable: true,
      },
      { id: LIST_LATER, title: 'Later', issueIds: ['30001'], droppable: true },
      { id: 'smart-1', title: 'Smart: Mine', issueIds: [], droppable: false },
    ],
    boardRows: [row('30001', 'GAMMA-1', { summary: 'Later item' }, {}, LIST_LATER)],
    containers: [
      { id: 'folder-work', kind: 'folder', path: 'Work', parentId: null },
      { id: LIST_TODAY, kind: 'list', path: 'Work / Today', parentId: 'folder-work' },
      { id: LIST_LATER, kind: 'list', path: 'Work / Later', parentId: 'folder-work' },
      { id: LIST_PAYMENTS, kind: 'list', path: 'Work / Payments', parentId: 'folder-work' },
      { id: 'smart-1', kind: 'smart', path: 'Smart: Mine', parentId: null },
    ],
    view: defaultViewState(),
    sync: { loading: false, lastSyncAt: SYNC_AT },
    canUndo: true,
    siteUrl: 'https://example.atlassian.net',
    signedIn: true,
    selectionToolbar: true,
    ...overrides,
  };
}

/** Status-grouped board for the list payload. */
export function statusBoardPayload(): CollectionPayload {
  const payload = listPayload();
  return {
    ...payload,
    view: { ...payload.view, mode: 'board', boardGroupBy: 'status' },
    board: [
      { id: 'To Do', title: 'To Do', issueIds: ['10002', '20008'], droppable: false },
      { id: 'In Progress', title: 'In Progress', issueIds: ['10001'], droppable: false },
    ],
  };
}

/** An intersection of "Today" and "Payments". */
export function listsPayload(): CollectionPayload {
  const rows = todayRows()
    .filter((item) => item.placements.some((placement) => placement.containerId === LIST_PAYMENTS))
    .map((item) => ({ ...item, sourceContainerId: undefined }));
  return listPayload({
    id: `lists:${JSON.stringify([LIST_TODAY, LIST_PAYMENTS])}`,
    title: 'Work / Today + Work / Payments',
    kind: 'lists',
    selectedLists: [LIST_TODAY, LIST_PAYMENTS],
    listFacets: [{ containerId: LIST_LATER, path: 'Work / Later', count: 1 }],
    manualOrder: false,
    acceptsDrops: false,
    rows,
    board: [],
    boardRows: [],
  });
}

/** A search payload; rows arrive in a separate search message. */
export function searchPayload(): CollectionPayload {
  return listPayload({
    id: 'search',
    title: 'Search Jira',
    kind: 'search',
    selectedLists: [],
    listFacets: [],
    manualOrder: false,
    acceptsDrops: false,
    rows: [],
    board: [],
    boardRows: [],
  });
}

/** A search result. */
export function searchState(overrides: Partial<SearchState> = {}): SearchState {
  return {
    query: 'payment',
    jql: 'text ~ "payment" ORDER BY updated DESC',
    rows: todayRows()
      .filter((item) => item.issue.summary.startsWith('Payment'))
      .map((item) => ({ ...item, sourceContainerId: undefined })),
    complete: false,
    loading: false,
    ...overrides,
  };
}

/** Details with unsafe-looking text, a link and comments. */
export function details(issueId = '10001'): IssueDetails {
  return {
    issueId,
    url: 'https://example.atlassian.net/browse/ALPHA-1',
    description: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Payload: <img src=x onerror=alert(1)>' },
          { type: 'break' },
          { type: 'text', text: 'bold part', marks: ['strong'] },
        ],
      },
      { type: 'heading', level: 2, content: [{ type: 'text', text: 'Steps' }] },
      {
        type: 'list',
        ordered: true,
        items: [
          [{ type: 'paragraph', content: [{ type: 'text', text: 'Open the page' }] }],
          [
            {
              type: 'paragraph',
              content: [{ type: 'link', text: 'docs link', href: 'https://example.com/docs' }],
            },
            {
              type: 'list',
              ordered: false,
              items: [[{ type: 'paragraph', content: [{ type: 'text', text: 'Nested item' }] }]],
            },
          ],
        ],
      },
      { type: 'code', text: '<script>alert(2)</script>' },
      { type: 'unsupported', text: '[table not shown]' },
    ],
    comments: [
      {
        id: 'c1',
        author: 'Grace Sample',
        created: '2026-03-08T10:00:00.000Z',
        body: [{ type: 'paragraph', content: [{ type: 'text', text: 'First comment' }] }],
      },
    ],
    commentTotal: 3,
  };
}

/** Synthetic Jira changes: ALPHA-2 has two changes (the newest by me), BETA-7 one event. */
export function withUpdates(rows: IssueRow[]): IssueRow[] {
  const updates: Record<string, IssueRow['update']> = {
    '10002': {
      issueId: '10002',
      unread: true,
      lastChangedAt: '2026-03-10T08:30:00.000Z',
      changes: [
        {
          id: 'ch-1',
          at: '2026-03-09T08:00:00.000Z',
          author: 'Grace Sample',
          field: 'priority',
          from: 'Medium',
          to: 'High',
        },
        {
          id: 'ch-2',
          at: '2026-03-10T08:30:00.000Z',
          author: 'Ada Example',
          byMe: true,
          field: 'status',
          from: 'To Do',
          to: 'In Progress',
        },
      ],
    },
    '20007': {
      issueId: '20007',
      unread: false,
      lastChangedAt: '2026-03-10T07:00:00.000Z',
      changes: [{ id: 'ch-3', at: '2026-03-10T07:00:00.000Z', field: 'New in Inbox' }],
    },
  };
  return rows.map((item) =>
    updates[item.issue.id] ? { ...item, update: updates[item.issue.id] } : item
  );
}

/** The "Today" list where two rows have undismissed changes. */
export function listWithUpdatesPayload(
  overrides: Partial<CollectionPayload> = {}
): CollectionPayload {
  return listPayload({ rows: withUpdates(todayRows()), ...overrides });
}

/** The automatically filled "Notifications" collection, newest change first. */
export function updatedPayload(overrides: Partial<CollectionPayload> = {}): CollectionPayload {
  const rows = withUpdates(todayRows())
    .filter((item) => item.update)
    .map((item) => ({ ...item, sourceContainerId: undefined }));
  return listPayload({
    id: 'updated',
    title: 'Notifications',
    kind: 'updated',
    selectedLists: [],
    listFacets: [],
    manualOrder: false,
    acceptsDrops: false,
    rows,
    board: [],
    boardRows: [],
    ...overrides,
  });
}
