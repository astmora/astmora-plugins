export type ActorType = "human" | "agent" | "pat";
export type RoleLevel = "owner" | "admin" | "member" | "guest";

export interface ActorContext {
  actorType: ActorType;
  actorId: string;
  actorName: string;
  workspaceId: string;
  role: RoleLevel;
  agentRunId?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  mode: "local";
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeInfo {
  mode: "local";
  dbBackend: string;
  blobBackend: string;
  defaultWorkspaceId: string;
  version: string;
}

export interface DesignTokens {
  brandColor: string;
  brandSecondary: string;
  surfaceBg: string;
  cardBg: string;
  textPrimary: string;
  textMuted: string;
  radiusPx: number;
  fontScale: number;
  safeAreaBottom: boolean;
}

export interface UserRoleSpec {
  name: string;
  permissions: string[];
}

export interface ProjectMeta {
  id: string;
  workspaceId: string;
  name: string;
  tagline: string;
  platform: "mobile-h5" | "web-saas" | "miniapp" | string;
  status: string;
  visibility: string;
  astmoraProjectId: string;
  repoPath: string;
  tokens: DesignTokens;
  userRoles: UserRoleSpec[];
  activeEpicId: string;
  epicIds: string[];
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EpicSummaryItem {
  id: string;
  name: string;
  status: string;
}

export interface ProjectSummary {
  id: string;
  workspaceId: string;
  name: string;
  tagline: string;
  platform: string;
  status: string;
  astmoraProjectId: string;
  repoPath: string;
  brandColor: string;
  brandSecondary: string;
  epicCount: number;
  epicNames: EpicSummaryItem[];
  prdCount: number;
  approvedPrdCount: number;
  screenCount: number;
  staleScreenCount: number;
  openPinCount: number;
  storyDoneCount: number;
  storyTotalCount: number;
  testCaseCount: number;
  testPassedCount: number;
  openBugCount: number;
  workItemCount: number;
  driveFileCount: number;
  updatedAt: string;
}

export interface AuditNote {
  severity: "high" | "medium" | "low";
  message: string;
  suggestion: string;
  resolved: boolean;
}

export type PrdBlockStatus = "draft" | "in_review" | "approved" | "stale" | "superseded";
export type PrdBlockKind = "feature" | "rule" | "edge_case" | "acceptance";

export interface PrdBlock {
  id: string;
  projectId: string;
  epicId: string;
  kind: PrdBlockKind;
  title: string;
  content: string;
  priority: string;
  screenIds: string[];
  status: PrdBlockStatus;
  checked: boolean;
  auditNote?: AuditNote | null;
  reviewNote?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  version: number;
  deletedAt?: string | null;
}

export interface CustomSection {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  badge?: string;
  items?: string[];
}

export interface ScreenStates {
  normal: string;
  empty: string;
  loading: string;
  error: string;
}

export interface ScreenRevision {
  version: number;
  note: string;
  at: string;
}

export interface ScreenNodeData {
  id: string;
  projectId: string;
  epicId: string;
  title: string;
  route: string;
  viewport: "mobile" | "desktop";
  template: string;
  summary: string;
  x: number;
  y: number;
  linkedBlockIds: string[];
  stale: boolean;
  staleReason?: string | null;
  htmlCode?: string | null;
  imageDataUrl?: string | null;
  htmlBlobSha256?: string | null;
  imageBlobSha256?: string | null;
  states: ScreenStates;
  customSections?: CustomSection[] | null;
  revisions: ScreenRevision[];
  version: number;
  deletedAt?: string | null;
}

export interface FlowEdgeData {
  id: string;
  projectId: string;
  epicId: string;
  source: string;
  target: string;
  label: string;
  condition?: string | null;
}

export interface AnnotationPin {
  id: string;
  projectId: string;
  epicId: string;
  screenId: string;
  xPercent: number;
  yPercent: number;
  authorRole: "pm" | "ui" | "dev" | "qa";
  authorName: string;
  selector?: string | null;
  content: string;
  resolved: boolean;
  linkedBugId?: string | null;
  aiAppliedNote?: string | null;
  createdAt: string;
}

export interface DevStory {
  id: string;
  title: string;
  role: "frontend" | "backend" | "fullstack" | "qa";
  priority: string;
  assignee: string;
  estimateHours: number;
  branchName?: string | null;
  linkedBlockIds: string[];
  linkedScreenIds: string[];
  status: string;
  stale: boolean;
  staleReason?: string | null;
  checklist: string[];
}

export interface BugTicket {
  id: string;
  title: string;
  severity: "blocker" | "critical" | "major" | "minor";
  status: "active" | "confirmed" | "resolved" | "closed";
  linkedBlockId?: string | null;
  linkedStoryId?: string | null;
  linkedScreenId?: string | null;
  linkedPinId?: string | null;
  reporter: string;
  assignee: string;
  reproSteps: string;
  resolutionNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorkItemType = "story" | "bug" | "task" | "sub_item";

export interface WorkItem {
  id: string;
  projectId: string;
  epicId?: string | null;
  cycleId?: string | null;
  moduleId?: string | null;
  parentId?: string | null;
  itemType: WorkItemType;
  title: string;
  description: string;
  role: string;
  priority: string;
  severity?: string | null;
  status: string;
  assignee: string;
  reporter: string;
  estimateHours: number;
  branchName?: string | null;
  prUrl?: string | null;
  dueDate?: string | null;
  labels: string[];
  linkedBlockIds: string[];
  linkedScreenIds: string[];
  linkedStoryId?: string | null;
  linkedPinId?: string | null;
  stale: boolean;
  staleReason?: string | null;
  checklist: string[];
  reproSteps: string;
  resolutionNote?: string | null;
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkItemRelation {
  id: string;
  projectId: string;
  sourceId: string;
  targetId: string;
  relationType: "blocks" | "blocked_by" | "relates_to" | "duplicate";
  createdAt: string;
}

export interface Module {
  id: string;
  projectId: string;
  name: string;
  description: string;
  lead: string;
  status: "backlog" | "planned" | "active" | "completed" | "paused";
  startDate?: string | null;
  targetDate?: string | null;
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Cycle {
  id: string;
  projectId: string;
  epicId?: string | null;
  name: string;
  description: string;
  status: "draft" | "active" | "completed";
  startDate: string;
  endDate: string;
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CycleBurndownPoint {
  date: string;
  totalItems: number;
  remainingItems: number;
  remainingHours: number;
  idealHours: number;
}

export interface IntakeItem {
  id: string;
  projectId: string;
  title: string;
  description: string;
  source: "human" | "agent" | "webhook" | "meeting";
  status: "pending" | "accepted" | "declined" | "duplicate";
  priority: string;
  linkedWorkItemId?: string | null;
  linkedScreenId?: string | null;
  reporter: string;
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SavedView {
  id: string;
  projectId: string;
  name: string;
  layout: "list" | "kanban" | "table" | "calendar" | "gantt";
  filtersJson: string;
  groupBy: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiEndpointSpec {
  id?: string;
  method: "GET" | "POST" | "PUT" | "DELETE" | string;
  path: string;
  summary: string;
  idempotent: boolean;
  authRequired: boolean;
  requestExample: string;
  responseExample: string;
}

export interface TestSuite {
  id: string;
  projectId: string;
  parentId?: string | null;
  name: string;
  description: string;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestCase {
  id: string;
  projectId: string;
  epicId: string;
  suiteId?: string | null;
  title: string;
  priority: string;
  caseType: string;
  reviewStatus: string;
  linkedBlockId?: string | null;
  linkedScreenId?: string | null;
  linkedApiRequestId?: string | null;
  precondition: string;
  steps: string[];
  expected: string;
  status: "untested" | "passed" | "failed" | "blocked";
  lastRunner?: string | null;
  lastRunAt?: string | null;
  version: number;
  deletedAt?: string | null;
}

export interface TestPlan {
  id: string;
  projectId: string;
  name: string;
  description: string;
  testCaseIds: string[];
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestRun {
  id: string;
  projectId: string;
  epicId?: string | null;
  testPlanId?: string | null;
  name: string;
  environment: string;
  status: "active" | "completed";
  dueDate?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TestRunResult {
  id: string;
  testRunId: string;
  testCaseId: string;
  testCaseTitle: string;
  status: "untested" | "passed" | "failed" | "blocked";
  notes: string;
  runner: string;
  linkedBugId?: string | null;
  updatedAt: string;
}

export interface GateMetrics {
  prdApprovedRatio: number;
  storyDoneRatio: number;
  testPassRatio: number;
  openBlockerBugs: number;
  openTotalBugs: number;
}

export interface ReleaseRecord {
  id: string;
  version: string;
  title: string;
  status: string;
  notes: string;
  gateMetrics: GateMetrics;
  createdAt: string;
}

export interface EpicSnapshot {
  id: string;
  label: string;
  note: string;
  createdAt: string;
  prdBlocks: PrdBlock[];
  tokens: DesignTokens;
  screenCount: number;
}

export interface StudioEpic {
  id: string;
  projectId: string;
  name: string;
  summary: string;
  status: string;
  goals: string[];
  nonGoals: string[];
  stateMachineMermaid: string;
  prdBlocks: PrdBlock[];
  screens: ScreenNodeData[];
  edges: FlowEdgeData[];
  pins: AnnotationPin[];
  stories: DevStory[];
  apiSpecs: ApiEndpointSpec[];
  testCases: TestCase[];
  bugs: BugTicket[];
  releases: ReleaseRecord[];
  snapshots: EpicSnapshot[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectWorkspaceData {
  project: ProjectMeta;
  epics: StudioEpic[];
}

export interface DriveNode {
  id: string;
  projectId: string;
  parentId?: string | null;
  ancestorPath: string[];
  nodeType: "folder" | "file" | "mount";
  name: string;
  mountLocalPath?: string | null;
  currentVersionId?: string | null;
  currentBlobSha256?: string | null;
  versionCount: number;
  mimeType: string;
  sizeBytes: number;
  createdBy: string;
  version: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DriveFileVersion {
  id: string;
  nodeId: string;
  projectId: string;
  versionNo: number;
  blobSha256: string;
  sizeBytes: number;
  mimeType: string;
  note: string;
  createdBy: string;
  createdAt: string;
}

export interface DriveShareLink {
  id: string;
  nodeId: string;
  projectId: string;
  token: string;
  hasPasscode: boolean;
  expiresAt?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface EntityAttachment {
  id: string;
  projectId: string;
  entityType: "work_item" | "prd_block" | "screen" | "test_case" | "test_run";
  entityId: string;
  driveNodeId: string;
  driveNodeName: string;
  mimeType: string;
  blobSha256?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface MeetingRoom {
  id: string;
  projectId: string;
  name: string;
  roomType: "video" | "audio" | "reception" | "office";
  access: "open" | "knock" | "dnd";
  provider: "mesh" | "local_memo";
  autoRecord: boolean;
  autoTranscribe: boolean;
  activeScreenId?: string | null;
  createdBy: string;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingParticipant {
  sessionId: string;
  userId: string;
  displayName: string;
  muted: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  followingScreenId?: string | null;
  joinedAt: string;
}

export interface MeetingKnockRequest {
  requestId: string;
  userId: string;
  displayName: string;
  requestedAt: string;
}

export interface EnrichedMeetingRoom {
  room: MeetingRoom;
  participants: MeetingParticipant[];
  knocks: MeetingKnockRequest[];
  activeScreenId?: string | null;
}

export interface MeetingJoinCreds {
  provider: "mesh";
  wsPath?: string;
  roomId: string;
  identity: string;
}

export interface MeetingNote {
  id: string;
  roomId: string;
  projectId: string;
  title: string;
  transcript: string;
  summary: string;
  actionItems: string[];
  recordingNodeId?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  workspaceId: string;
  projectId: string;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  actorType: string;
  actorId: string;
  actorName: string;
  agentRunId?: string | null;
  diffBeforeJson?: string | null;
  diffAfterJson?: string | null;
  createdAt: string;
}

export interface Notification {
  id: string;
  workspaceId: string;
  projectId?: string | null;
  recipientId: string;
  title: string;
  body: string;
  entityType?: string | null;
  entityId?: string | null;
  readAt?: string | null;
  createdAt: string;
}

export interface SearchHit {
  entityType: string;
  entityId: string;
  projectId: string;
  title: string;
  snippet: string;
  updatedAt: string;
}

export interface TrashItem {
  entityType: string;
  entityId: string;
  projectId: string;
  title: string;
  deletedAt: string;
}

export interface StudioChangeEvent {
  type: string;
  source: string;
  workspaceId: string;
  projectId: string;
  epicId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  timestamp: string;
}

export interface GitStatusReport {
  available: boolean;
  repoPath: string;
  branch?: string | null;
  dirtyFiles: string[];
  recentCommits: { hash: string; subject: string; at: string; author: string }[];
  error?: string | null;
}

export interface MyWorkSnapshot {
  openWorkItems: WorkItem[];
  pendingPrds: PrdBlock[];
  recentAgentActivity: ActivityEvent[];
  notifications: Notification[];
}

export interface EntityComment {
  id: string;
  projectId: string;
  entityType: string;
  entityId: string;
  authorId: string;
  authorName: string;
  authorType: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatChannel {
  id: string;
  projectId: string;
  name: string;
  topic: string;
  channelType: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  channelId: string;
  authorId: string;
  authorName: string;
  authorType: string;
  body: string;
  linkedEntityType?: string | null;
  linkedEntityId?: string | null;
  createdAt: string;
}

export type WorkbenchSection =
  | "hub"
  | "my-work"
  | "work-items"
  | "cycles"
  | "modules"
  | "intake"
  | "prd"
  | "canvas"
  | "api-specs"
  | "qa";

// Apifox API Management, Mock Server & Automated Testing
export interface ApiKeyValue {
  key: string;
  value: string;
  enabled: boolean;
  description: string;
}

export type ApiAssertionKind =
  | "status_equals"
  | "status_2xx"
  | "body_contains"
  | "json_path_exists"
  | "json_path_equals"
  | "response_time_lt";

export interface ApiAssertion {
  id: string;
  kind: ApiAssertionKind | string;
  target: string;
  expected: string;
  enabled: boolean;
}

export interface ApiExtractor {
  id: string;
  varName: string;
  source: "json_path" | "header" | string;
  expression: string;
  enabled: boolean;
}

export interface ApiEnvironment {
  id: string;
  projectId: string;
  name: string;
  baseUrl: string;
  variables: Record<string, string>;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApiCollection {
  id: string;
  projectId: string;
  parentId?: string | null;
  name: string;
  description: string;
  sortOrder: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ApiRequestStatus = "designing" | "developing" | "testing" | "released" | "deprecated";
export type ApiBodyType = "none" | "json" | "raw" | "form-urlencoded";

export interface ApiRequest {
  id: string;
  projectId: string;
  collectionId?: string | null;
  name: string;
  method: string;
  url: string;
  status: ApiRequestStatus | string;
  headers: ApiKeyValue[];
  queryParams: ApiKeyValue[];
  bodyType: ApiBodyType | string;
  bodyContent: string;
  assertions: ApiAssertion[];
  extractors: ApiExtractor[];
  mockEnabled: boolean;
  mockStatus: number;
  mockBody: string;
  description: string;
  linkedBlockId?: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestScenarioStep {
  id: string;
  apiRequestId: string;
  name: string;
  enabled: boolean;
}

export interface TestScenario {
  id: string;
  projectId: string;
  name: string;
  description: string;
  environmentId?: string | null;
  steps: TestScenarioStep[];
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssertionOutcome {
  assertionId: string;
  kind: string;
  target: string;
  expected: string;
  actual: string;
  passed: boolean;
  message: string;
}

export interface ApiExecutionStepResult {
  stepName: string;
  apiRequestId?: string | null;
  testCaseId?: string | null;
  method: string;
  resolvedUrl: string;
  statusCode: number;
  durationMs: number;
  responseSize: number;
  responseHeaders: Record<string, string>;
  responseBody: string;
  assertions: AssertionOutcome[];
  extractedVars: Record<string, string>;
  passed: boolean;
  error?: string | null;
}

export interface AutomationRun {
  id: string;
  projectId: string;
  targetType: string;
  targetId: string;
  targetName: string;
  environmentId?: string | null;
  environmentName: string;
  status: "passed" | "failed" | string;
  totalCount: number;
  passedCount: number;
  failedCount: number;
  durationMs: number;
  results: ApiExecutionStepResult[];
  triggeredBy: string;
  createdAt: string;
}
