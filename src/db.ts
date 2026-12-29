import { GridFSBucket, MongoClient, type ObjectId } from 'mongodb'
import { config } from './config.ts'
import type { Settings } from './settings.ts'
import type {
  BookingStage,
  CategoryId,
  DayId,
  DocumentType,
  FrequencyId,
  GroupType,
  Language,
  NextStep,
  PaymentMethodId,
  PlanId,
  RecipientId,
  Relationship,
  SupportTopic,
} from './contract.ts'

// Fields marked optional were added later, so older documents may not have them.

export type User = { _id: ObjectId; fullName: string; email: string; phone: string; passwordHash: string; termsAcceptedAt: Date; createdAt: Date }

/** `_id` is a hash of the cookie token, so a leaked database does not leak usable sessions. */
export type SessionDoc = { _id: string; userId: ObjectId; expiresAt: Date }

/** `_id` is a hash of the emailed token. */
export type PasswordReset = { _id: string; userId: ObjectId; expiresAt: Date }

/** `_id` is the user's id. */
export type OnboardingDoc = { _id: ObjectId; recipient?: RecipientId; plan?: PlanId; frequency?: FrequencyId; payment?: PaymentMethodId }

export type Plan = {
  _id: ObjectId
  userId: ObjectId
  plan: PlanId
  recipient: RecipientId
  frequency: FrequencyId
  payment: PaymentMethodId
  amount: number | null
  consentedAt: Date
  paymentConfirmedAt: Date | null
  enrolmentConfirmedAt: Date | null
  nextContributionAt: Date | null
  renewsAt: Date | null
  levelProgress: number
  recurring?: boolean
  requestedPlan?: PlanId | null
  createdAt: Date
}

export type Beneficiary = {
  _id: ObjectId
  userId: ObjectId
  name: string
  initials: string
  status: 'pending' | 'active'
  relationship?: Relationship
  dateOfBirth?: string
  phone?: string
  /** Given out with the first health card. */
  memberNumber?: string
  cardToken?: string
  createdAt: Date
}

export type Claim = {
  _id: ObjectId
  userId: ObjectId
  beneficiaryId: ObjectId
  beneficiaryName: string
  reference: string
  provider: string
  serviceDate: string
  amount: number
  description: string
  status: 'submitted' | 'approved' | 'declined'
  submittedAt: Date
}

export type Group = { _id: ObjectId; ownerId: ObjectId; name: string; type: GroupType; inviteCode: string; createdAt: Date }
export type GroupMember = { _id: ObjectId; groupId: ObjectId; userId: ObjectId; joinedAt: Date }

export type SupportRequest = {
  _id: ObjectId
  /** Null when sent from the public contact page. */
  userId: ObjectId | null
  contact: { fullName: string; email: string }
  number: string
  topic: SupportTopic
  message: string
  reference: string | null
  status: 'open' | 'answered'
  reply: string | null
  createdAt: Date
}

export type Contribution = {
  _id: ObjectId
  planId: ObjectId
  userId: ObjectId
  amount: number | null
  method: PaymentMethodId
  status: 'processing' | 'successful' | 'failed'
  date: Date
}

export type Notification = { _id: ObjectId; userId: ObjectId; message: string; link?: string; readAt: Date | null; createdAt: Date }

export type ProDocument = { fileId: ObjectId; fileName: string; status: 'in_review' | 'verified' | 'rejected'; uploadedAt: Date }

/** `_id` is the user's id. */
export type Professional = {
  _id: ObjectId
  category: CategoryId | null
  documents: Partial<Record<DocumentType, ProDocument>>
  services: { _id: ObjectId; name: string; durationMinutes: number; details: string; price: number; offered: boolean }[]
  servicesSavedAt: Date | null
  travelCharges: { upTo5: number | null; upTo15: number | null; upTo30: number | null }
  days: { day: DayId; available: boolean; start: string; end: string }[]
  availabilitySavedAt: Date | null
  breakMinutes: number
  online: boolean
  title: string | null
  headline: string | null
  city: string | null
  payoutAccount: { bank: string; last4: string } | null
  stats: { rating: number | null; reviews: number; bookings: number; favourites: number; repeatCustomers: number }
  sample: boolean
  bio?: string | null
  languages?: Language[]
  photo?: { fileId: ObjectId; contentType: string } | null
  timeOff?: { _id: ObjectId; start: string; end: string; reason: string }[]
  createdAt: Date
}

export type BookingDoc = {
  _id: ObjectId
  professionalId: ObjectId
  reference: string
  customerName: string
  service: string
  area: string
  address: string
  distanceKm: number
  travelMinutes: number
  customerNote: string
  scheduledFor: Date
  durationMinutes: number
  price: number
  /** Fixed when the booking is made, so later rate changes do not alter it. */
  commissionPercent: number | null
  status: 'requested' | 'declined' | BookingStage
  respondBy: Date
  careNotes: string
  nextSteps: NextStep[]
  completedAt: Date | null
  payoutId: ObjectId | null
}

export type PayoutDoc = { _id: ObjectId; professionalId: ObjectId; date: Date | null; status: 'scheduled' | 'paid'; reference: string | null; paidAt: Date | null }

export type Review = { _id: ObjectId; professionalId: ObjectId; author: string; stars: number; text: string; service: string; date: Date; reply?: string; bookingId?: ObjectId }

export type Message = { _id: ObjectId; bookingId: ObjectId; from: 'professional' | 'customer'; text: string; sentAt: Date }

export const client = new MongoClient(config.mongoUri, { ignoreUndefined: true })
export const database = client.db(config.dbName)

export const db = {
  users: database.collection<User>('users'),
  sessions: database.collection<SessionDoc>('sessions'),
  passwordResets: database.collection<PasswordReset>('passwordResets'),
  onboarding: database.collection<OnboardingDoc>('onboarding'),
  plans: database.collection<Plan>('plans'),
  beneficiaries: database.collection<Beneficiary>('beneficiaries'),
  contributions: database.collection<Contribution>('contributions'),
  claims: database.collection<Claim>('claims'),
  groups: database.collection<Group>('groups'),
  groupMembers: database.collection<GroupMember>('groupMembers'),
  supportRequests: database.collection<SupportRequest>('supportRequests'),
  notifications: database.collection<Notification>('notifications'),
  professionals: database.collection<Professional>('professionals'),
  bookings: database.collection<BookingDoc>('bookings'),
  messages: database.collection<Message>('messages'),
  payouts: database.collection<PayoutDoc>('payouts'),
  reviews: database.collection<Review>('reviews'),
  settings: database.collection<Partial<Settings> & { _id: string }>('settings'),
  counters: database.collection<{ _id: string; value: number }>('counters'),
}

export const documentFiles = new GridFSBucket(database, { bucketName: 'documentFiles' })

export async function createIndexes() {
  await Promise.all([
    db.users.createIndex({ email: 1 }, { unique: true }),
    db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.sessions.createIndex({ userId: 1 }),
    db.plans.createIndex({ userId: 1 }, { unique: true }),
    db.beneficiaries.createIndex({ userId: 1, createdAt: 1 }),
    db.beneficiaries.createIndex({ cardToken: 1 }, { unique: true, sparse: true }),
    db.passwordResets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.passwordResets.createIndex({ userId: 1 }),
    db.claims.createIndex({ userId: 1, submittedAt: -1 }),
    db.groups.createIndex({ ownerId: 1 }, { unique: true }),
    db.groups.createIndex({ inviteCode: 1 }, { unique: true }),
    db.groupMembers.createIndex({ groupId: 1, userId: 1 }, { unique: true }),
    db.groupMembers.createIndex({ userId: 1 }),
    db.supportRequests.createIndex({ userId: 1, createdAt: -1 }),
    db.messages.createIndex({ bookingId: 1, sentAt: 1 }),
    db.reviews.createIndex({ bookingId: 1 }, { unique: true, sparse: true }),
    db.contributions.createIndex({ userId: 1, date: -1 }),
    db.notifications.createIndex({ userId: 1, readAt: 1 }),
    db.bookings.createIndex({ professionalId: 1, status: 1, scheduledFor: 1 }),
    db.bookings.createIndex({ reference: 1 }, { unique: true }),
    // At most one open payout per professional.
    db.payouts.createIndex({ professionalId: 1 }, { unique: true, partialFilterExpression: { status: 'scheduled' } }),
    db.payouts.createIndex({ professionalId: 1, date: -1 }),
    db.reviews.createIndex({ professionalId: 1, date: -1 }),
  ])
}

export async function nextNumber(name: string, start: number) {
  await db.counters.updateOne({ _id: name }, { $setOnInsert: { value: start } }, { upsert: true })
  const counter = await db.counters.findOneAndUpdate({ _id: name }, { $inc: { value: 1 } }, { returnDocument: 'after' })
  return counter!.value
}
