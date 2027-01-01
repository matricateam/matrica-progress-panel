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
  | 'waiting_on_external'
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
  prRepoName?: string | null;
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
  | 'code_review'
  | 'linked_pr_issue'
  | 'sub_issue';

export type PrerequisiteStatus = 'open' | 'done' | 'unknown';

export type GitHubResourceType = 'issue' | 'pull_request' | 'unknown';

export interface CanonicalResourceIdentity {
  owner: string | null;
  repo: string | null;
  resourceType: GitHubResourceType;
  number: number;
  key: string;
}

export type RelationshipKind =
  | 'confirmed_prerequisite'
  | 'dependent_issue'
  | 'implementation_pr'
  | 'ordinary_reference'
  | 'related_issue'
  | 'unknown_relationship';

export interface ClassifiedRelationship {
  kind: RelationshipKind;
  resource: CanonicalResourceIdentity | null;
  label?: string | null;
  url?: string | null;
  source?: string;
}

export interface PrerequisiteCounts {
  total: number;
  completed: number;
  unresolved: number;
  unknown: number;
}

export interface TaskPrerequisite {
  id: string;
  label: string;
  refType: 'issue' | 'pull_request' | 'text';
  refNumber?: number | null;
  refOwner?: string | null;
  refRepoName?: string | null;
  refUrl?: string | null;
  canonicalKey?: string | null;
  linkedItemId?: string | null;
  status: PrerequisiteStatus;
  source: PrerequisiteSource;
  fromCodeReview: boolean;
  isCircular?: boolean;
  notedBy?: PersonInfo | null;
  notedAt?: string | null;
  sourcePrNumber?: number | null;
  waitingOn?: PersonInfo[];
  pendingKind?: PendingKind | null;
}

export interface PendingAction {
  id: string;
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  actor: PersonInfo | null;
  requestedBy: PersonInfo[];
  summary: string;
  sourceKind: 'issue' | 'pull_request' | 'mention';
  sourceNumber: number | null;
  sourceRepoName: string;
  sourceTitle?: string | null;
  sourceUrl?: string | null;
  waitingSince: string;
}

export interface ExternalWaitingEntry {
  id: string;
  person: PersonInfo | null;
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  summary: string;
  targetKind: 'issue' | 'pull_request';
  targetItemId: string | null;
  targetOwner?: string | null;
  targetRepoName: string;
  targetNumber: number | null;
  targetCanonicalKey?: string | null;
  targetTitle: string;
  targetUrl: string | null;
  prNumber?: number | null;
  prOwner?: string | null;
  prRepoName?: string | null;
  prUrl?: string | null;
  relation: 'prerequisite' | 'linked_pr_issue' | 'sub_issue';
  waitingSince: string;
}

export interface DependentItemRef {
  id: string;
  kind: 'issue' | 'pull_request' | 'draft';
  number: number | null;
  owner?: string | null;
  repoName: string;
  canonicalKey?: string | null;
  title: string;
  url: string | null;
  isCircular?: boolean;
}

export type DownstreamImpactCategory = 'final_prerequisite' | 'still_waiting' | 'unknown';

export type DownstreamImpactUncertaintyCode =
  | 'stale_data'
  | 'incomplete_relationships'
  | 'missing_dependent_data'
  | 'unknown_prerequisites'
  | 'unknown_relationship_entries'
  | 'circular_dependency';

export interface DownstreamDependentImpact {
  id: string;
  kind: 'issue' | 'pull_request' | 'draft';
  number: number | null;
  owner: string | null;
  repoName: string;
  canonicalKey: string;
  title: string;
  url: string | null;
  category: DownstreamImpactCategory;
  /** Number of other confirmed open prerequisites remaining on this dependent if the current item is completed. */
  remainingOpenCount: number;
  /** Number of unknown-status prerequisites on this dependent. */
  unknownPrerequisiteCount: number;
  /** True when the dependency edge between this dependent and the current item belongs to a cycle. */
  isCircular: boolean;
  /** True when this dependent is present in the tracked dataset and supports internal drawer navigation. */
  canNavigateInternally: boolean;
  /** Machine-readable uncertainty cause when category === 'unknown'. */
  uncertaintyCode: DownstreamImpactUncertaintyCode | null;
  /** Brief Persian explanation of uncertainty when category === 'unknown'. */
  uncertaintyReason: string | null;
}

export interface DownstreamImpactSummary {
  /** True when the current item is already completed (potential impact is intentionally not calculated). */
  isCurrentItemCompleted: boolean;
  /** Total unique unresolved direct dependents across all three categories. */
  totalUnresolvedDependents: number;
  /** Dependents for which the current item is the final confirmed outstanding prerequisite. */
  finalPrerequisite: DownstreamDependentImpact[];
  /** Dependents with other confirmed remaining open prerequisites. */
  stillWaiting: DownstreamDependentImpact[];
  /** Dependents whose impact cannot be reliably determined. */
  unknown: DownstreamDependentImpact[];
  finalPrerequisiteCount: number;
  stillWaitingCount: number;
  unknownCount: number;
}

export interface DownstreamImpactContext {
  isStale?: boolean;
  staleReason?: string | null;
  enrichmentStatus?: SyncEnrichmentStatus | null;
}

export interface LinkedPullRequest {
  id: string;
  number: number;
  title: string;
  url: string | null;
  repoOwner?: string | null;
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
  repoOwner?: string | null;
  repoName: string;
  projectStatus: string | null;
  priority: string | null;
  labels: Array<{ name: string; color: string }>;
  assignees: PersonInfo[];
  author: PersonInfo | null;
  linkedPrs: LinkedPullRequest[];
  prerequisites: TaskPrerequisite[];
  prerequisiteCounts?: PrerequisiteCounts;
  dependencyCycles?: string[][];
  relationships?: ClassifiedRelationship[];
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  waitingOn: PersonInfo[];
  requestersWaiting: PersonInfo[];
  requestedBy: PersonInfo[];
  waitingSummary: string;
  requesterContext: string | null;
  activeMentions?: ActiveMention[];
  actions?: PendingAction[];
  externalWaitingOn?: ExternalWaitingEntry[];
  blockingItems?: DependentItemRef[];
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

export interface ProjectRateLimitInfo {
  limit: number | null;
  remaining: number | null;
  used: number | null;
  resetAt: string | null;
}

export interface SyncEnrichmentStatus {
  externalRefsTotal: number;
  externalRefsResolved: number;
  externalRefsUnresolved: number;
  externalRefsIncomplete: boolean;
  openIssuesIncomplete?: boolean;
  blockedByIncomplete?: boolean;
  mentionsIncomplete?: boolean;
}

export interface ProjectStatusResponse {
  schemaVersion?: number;
  projectTitle: string;
  projectUrl: string | null;
  fetchedAt: string;
  lastSuccessfulSyncAt?: string;
  authMode: 'token' | 'oauth';
  repositories: ProjectRepo[];
  items: TrackedItem[];
  summary: ProjectSummary;
  rateLimit?: ProjectRateLimitInfo | null;
  isStale?: boolean;
  staleReason?: string | null;
  enrichmentStatus?: SyncEnrichmentStatus | null;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  authMode: 'token' | 'oauth' | 'none';
  oauthConfigured: boolean;
}
