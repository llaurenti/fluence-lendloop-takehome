export type ToolCategory =
  | "power_tools"
  | "hand_tools"
  | "garden"
  | "automotive"
  | "kitchen"
  | "other";
export type ToolCondition = "excellent" | "good" | "fair";
export type NeighborhoodPolicy = "same_neighborhood" | "all_with_filter";
export type LoanActionKind = "approve" | "decline" | "cancel" | "pickup" | "return";

export interface NeighborhoodVO {
  label: string;
  normalized: string;
}

export interface MemberView {
  id: string;
  displayName: string;
  email?: string;
  neighborhood: NeighborhoodVO;
  role: "member" | "admin";
  averageRating: number | null;
  reviewCount: number;
  reviews: Array<{
    id: string;
    loanId: string;
    reviewerName: string;
    toolTitle: string;
    rating: number;
    comment: string;
    createdAt: string;
  }>;
}

export interface ToolView {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerRating: number | null;
  ownerReviewCount: number;
  title: string;
  description: string;
  category: ToolCategory;
  condition: ToolCondition;
  neighborhood: NeighborhoodVO;
  status: "available" | "archived";
  createdAt: string;
}

export interface LoanView {
  id: string;
  toolId: string;
  toolTitle: string;
  lenderId: string;
  lenderName: string;
  borrowerId: string;
  borrowerName: string;
  window: { startDate: string; dueDate: string };
  status: "requested" | "approved" | "active" | "returned" | "declined" | "cancelled";
  note?: string;
  overdue: boolean;
  lastReminderSentAt?: string;
  actorAlreadyReviewed: boolean;
}

export interface WebhookDelivery {
  event: {
    eventId: string;
    idempotencyKey: string;
    type: string;
    occurredAt: string;
    payload: Record<string, unknown>;
  };
  targetUrl: string | null;
  delivered: boolean;
  statusCode: number | null;
  error?: string;
  signaturePreview: string;
  timestamp: string;
}

export interface AuditEntry {
  timestamp: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: "success" | "denied" | "error";
  metadata?: Record<string, unknown>;
}

export interface AppState {
  actor: { memberId: string; role: "member" | "admin"; neighborhood: NeighborhoodVO };
  neighborhoodPolicy: NeighborhoodPolicy;
  authAdapter: string;
  storageAdapter: string;
  members: MemberView[];
  tools: ToolView[];
  loans: LoanView[];
  webhookDeliveries: WebhookDelivery[];
  auditLog: AuditEntry[];
}

export interface ActionFeedback {
  ok: boolean;
  message: string;
}

export interface LendLoopClientBackend {
  readonly state: AppState | null;
  readonly busy: boolean;
  listTool(input: {
    title: string;
    description: string;
    category: ToolCategory;
    condition: ToolCondition;
  }): Promise<ActionFeedback>;
  archiveTool(toolId: string, title: string): Promise<ActionFeedback>;
  requestLoan(input: {
    toolId: string;
    toolTitle: string;
    startDate: string;
    dueDate: string;
    note?: string;
  }): Promise<ActionFeedback>;
  loanAction(loanId: string, action: LoanActionKind): Promise<ActionFeedback>;
  submitReview(input: {
    loanId: string;
    rating: number;
    comment: string;
  }): Promise<ActionFeedback>;
  togglePolicy(next: NeighborhoodPolicy): Promise<ActionFeedback>;
  triggerOverdueSweep(): Promise<ActionFeedback>;
  refresh(): Promise<void>;
}
