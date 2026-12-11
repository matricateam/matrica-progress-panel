export interface PersonInfo {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  isTeam?: boolean;
}

export type PendingKind =
  | 'implementation'
  | 'changes_requested'
  | 'commented_awaiting_author'
  | 'mentioned_awaiting_response'
  | 'code_review'
  | 'ready_to_merge'
  | 'unassigned_implementation'
  | 'unassigned_review'
  | 'blocked'
  | 'backlog'
  | 'completed';

export type PendingCategory = 'implementation' | 'code_review' | 'backlog' | 'completed';

export interface ActiveMention {
  mentioned: PersonInfo;
  mentionedBy: PersonInfo | null;
  at: string;
  source: 'issue' | 'pull_request';
  prNumber?: number | null;
}

export interface PrReviewSummary {
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING' | string;
  submittedAt: string;
  reviewer: PersonInfo | null;
}

export type PrerequisiteSource =
  | 'github_blocked_by'
  | 'project_field'
  | 'issue_body'
  | 'issue_comment'
  | 'pr_body'
  | 'pr_stack'
  | 'code_review';

export type PrerequisiteStatus = 'open' | 'done' | 'unknown';

export interface TaskPrerequisite {
  id: string;
  label: string;
  refType: 'issue' | 'pull_request' | 'text';
  refNumber?: number | null;
  refRepoName?: string | null;
  refUrl?: string | null;
  linkedItemId?: string | null;
  status: PrerequisiteStatus;
  source: PrerequisiteSource;
  fromCodeReview: boolean;
  notedBy?: PersonInfo | null;
  notedAt?: string | null;
  sourcePrNumber?: number | null;
}

export interface LinkedPullRequest {
  id: string;
  number: number;
  title: string;
  url: string | null;
  repoName: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  author: PersonInfo | null;
  requestedReviewers: PersonInfo[];
  reviews: PrReviewSummary[];
  latestCommitAt: string | null;
  createdAt: string;
  updatedAt: string;
  linkSource?: 'github' | 'description';
}

export interface ProjectRepo {
  id: string;
  name: string;
  url: string | null;
  description: string | null;
  primaryLanguage: { name: string; color: string | null } | null;
  pendingCount: number;
  implementationCount: number;
  reviewCount: number;
  unassignedCount: number;
  backlogCount: number;
  completedCount: number;
}

export interface TrackedItem {
  id: string;
  kind: 'issue' | 'pull_request' | 'draft';
  number: number | null;
  title: string;
  url: string | null;
  repoId: string;
  repoName: string;
  projectStatus: string | null;
  priority: string | null;
  labels: Array<{ name: string; color: string }>;
  assignees: PersonInfo[];
  author: PersonInfo | null;
  linkedPrs: LinkedPullRequest[];
  prerequisites: TaskPrerequisite[];
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  waitingOn: PersonInfo[];
  requestersWaiting: PersonInfo[];
  requestedBy: PersonInfo[];
  waitingSummary: string;
  requesterContext: string | null;
  activeMentions?: ActiveMention[];
  createdAt: string;
  updatedAt: string;
  waitingSince: string;
}

export interface ProjectSummary {
  totalPending: number;
  activePending: number;
  implementationPending: number;
  changesRequested: number;
  codeReviewPending: number;
  readyToMerge: number;
  unassignedPending: number;
  backlogCount: number;
  blockedCount: number;
  completedCount: number;
}

export interface ProjectStatusResponse {
  projectTitle: string;
  projectUrl: string | null;
  fetchedAt: string;
  authMode: 'token' | 'oauth';
  repositories: ProjectRepo[];
  items: TrackedItem[];
  summary: ProjectSummary;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  authMode: 'token' | 'oauth' | 'none';
  oauthConfigured: boolean;
}
