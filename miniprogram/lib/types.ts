export interface User {
  id: string
  username: string
  displayName: string
  role: 'member' | 'leader' | 'admin' | 'observer'
  memberType: string
  orgUnit: string | null
  capabilities: string[]
  globalCapabilities?: string[]
  capabilityOverrides?: Array<{ capabilityCode: string; effect: string }>
  uiColorMode?: 'light' | 'dark' | 'auto' | 'system'
  uiTheme?: 'crimson-documentary' | 'dawn-formation' | 'minimal'
  systemAccessLevel?: 'TEAM' | 'DEVELOPER'
  mustChangePassword?: boolean
}

export interface AttendanceCounts {
  recorded: number
  present: number
  leave: number
  absent: number
}

export type SessionType = 'TRAINING' | 'TASK'
export type TaskSize = 'LARGE' | 'SMALL'

export interface Training {
  id: string
  name: string
  sessionDate: string
  scheduledAt?: string | null
  scheduledTime?: string | null
  endsAt?: string | null
  trainingPeriod?: string
  sessionType?: string
  status?: string
  taskSize?: TaskSize | null
  taskNotes?: string | null
  semesterName?: string | null
  semesterStatus?: string
  isCurrentSemester?: boolean
  finalizedAt?: string | null
  cancellationReason?: string | null
  recordedCount?: number
  location?: string | null
  targetSquadronName?: string | null
  targetMemberCategory?: 'RESERVE' | 'FORMAL' | null
  automaticCloseAt?: string | null
  automaticSealAt?: string | null
  targetGroupName?: string | null
  participantCount?: number
  isParticipant?: boolean
  canApplyForLeave?: boolean
  leaveUnavailableReason?: string | null
  myLeaveId?: string | null
}

export interface AttendanceRecord {
  sessionId: string
  name: string
  sessionDate: string
  sessionType: string
  trainingPeriod: string
  taskSize?: TaskSize | null
  status: string
}

export interface PersonalAttendance {
  records: AttendanceRecord[]
  tasks: Training[]
  counts: AttendanceCounts
}

export interface VisitorOverview {
  semester: { id: string; name: string } | null
  trainings: Training[]
  members: { displayName: string; memberType: string; dutyGroup: string | null; positions: string[]; squadronName: string | null; squadNames: string[] }[]
  squadrons: { id: string; name: string; memberCount: number }[]
  squads: { id: string; name: string; memberCount: number }[]
  assets: { name: string; totalQuantity: number; availableQuantity: number; variantCount: number }[]
}

export interface Dashboard {
  semester: string
  attendance: AttendanceCounts
  memberType: string
  leaves: { total: number; pending: number; approved: number }
  pendingApprovals: number
  pendingAssetApprovals: number
  pendingAssetRequests: number
  activeLoans: number
  nextTraining: { date: string; label: string; time: string | null; location: string | null; targetGroupName: string | null } | null
}

export interface Leave {
  id: string
  userId: string
  displayName: string
  trainingDate: string
  trainingName: string | null
  trainingPeriod: string
  leaveType: string
  reason: string
  status: string
  reviewNote: string | null
  approverName: string | null
  eligibleApproverNames: string[]
  routingLabel: string
  isHistory: boolean
  canCancelDirectly: boolean
  canRequestCancellation: boolean
  canReview: boolean
  canReviewCancellation: boolean
  cancellationRequestId: string | null
  cancellationRequestStatus: string | null
  cancellationReviewNote: string | null
}

export interface LeaveRouting {
  routingLabel: string
  blockingReason: string | null
  eligibleApproverNames: string[]
}

export interface InboxItem {
  key: string
  type: string
  priority: 'URGENT' | 'ACTION' | 'INFO'
  title: string
  description: string
  actionLabel: string
  link: string
  entityId: string
  status: string
  isRead: boolean
  isCompleted: boolean
  createdAt: string
}

export interface InboxCounts { total: number; unread: number; urgent: number; action: number }

export interface Variant {
  id: string
  label: string
  fit: string
  totalQuantity: number
  availableQuantity: number
  isActive: boolean
  borrowEligibility?: { canRequest: boolean }
  notes?: { id: string; content: string; status: string }[]
}

export interface Category {
  id: string
  name: string
  trackingMode: string
  overviewGroup: string | null
  variants: Variant[]
}

export interface LoanItem {
  variantId: string
  categoryId?: string
  categoryName?: string
  name?: string
  label: string
  quantity: number
  returnedQuantity?: number
  allowPartialReturn?: boolean
}

export interface Loan {
  id: string
  borrowerUsername: string
  borrowerName: string
  borrowedAt: string
  dueAt: string | null
  purpose: string
  status: string
  items: LoanItem[]
}

export interface AssetRequest {
  id: string
  requesterId: string
  requesterName: string
  status: string
  createdAt: string
  reviewNote: string | null
  items: LoanItem[]
  purpose?: string
  dueAt?: string | null
  note?: string | null
  loanId?: string | null
  canReview: boolean
  canDispatch?: boolean
  canReceive?: boolean
  eligibilityBlocked?: boolean
}

export interface AssetPermissions {
  canReviewUniform: boolean
  canDispatchUniform: boolean
}
