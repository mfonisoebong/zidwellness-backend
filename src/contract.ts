/**
 * The API contract: every request body and response, as zod schemas.
 * This file is identical in zidwellness-backend (src/contract.ts) and
 * zidwellness-frontend (src/api/contract.ts). Change both together.
 */
import { z } from 'zod'

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id')
const isoDate = z.iso.datetime()
/** Whole naira. Null means the figure is not configured yet, so it must not be shown as a number. */
const amount = z.number().int().nullable()

// Shared values

export const RecipientId = z.enum(['myself', 'family', 'parents', 'someone'])
export const PlanId = z.enum(['basic', 'standard', 'premium', 'gold'])
export const FrequencyId = z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'yearly'])
export const PaymentMethodId = z.enum(['card', 'bank', 'manual'])
export const CategoryId = z.enum(['doctor', 'nurse', 'pharmacist', 'lab', 'physio', 'caregiver', 'dentist', 'counsellor'])
export const DocumentType = z.enum(['governmentId', 'licence', 'qualification', 'addressProof'])
export const DayId = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
export const NextStep = z.enum(['prescription', 'labTest', 'followUp'])
export const BookingStage = z.enum(['confirmed', 'on_the_way', 'in_care', 'completed'])

export type RecipientId = z.infer<typeof RecipientId>
export type PlanId = z.infer<typeof PlanId>
export type FrequencyId = z.infer<typeof FrequencyId>
export type PaymentMethodId = z.infer<typeof PaymentMethodId>
export type CategoryId = z.infer<typeof CategoryId>
export type DocumentType = z.infer<typeof DocumentType>
export type DayId = z.infer<typeof DayId>
export type NextStep = z.infer<typeof NextStep>
export type BookingStage = z.infer<typeof BookingStage>

// Requests

const phone = z
  .string()
  .trim()
  .regex(/^[\d\s+()-]*$/, 'Enter an 11-digit phone number, e.g. 0803 123 4567.')
  .refine((value) => value.replace(/\D/g, '').length === 11, 'Enter an 11-digit phone number, e.g. 0803 123 4567.')
const newPassword = z
  .string()
  .min(8, 'Use at least 8 characters, with a number.')
  .max(128, 'Use 128 characters or fewer.')
  .regex(/\d/, 'Use at least 8 characters, with a number.')
const fullName = z.string().trim().min(2, 'Enter your full name.').max(100, 'Use 100 characters or fewer.')
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'))

export const SignupInput = z
  .object({
    fullName,
    email,
    phone,
    password: newPassword,
    confirmPassword: z.string().min(1, 'Re-enter your password.'),
    acceptTerms: z.boolean().refine(Boolean, 'Agree to the terms to create an account.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords do not match.',
  })

export const LoginInput = z.object({ email, password: z.string().min(1, 'Enter your password.').max(128) })

export const OnboardingInput = z
  .object({ recipient: RecipientId, plan: PlanId, frequency: FrequencyId, payment: PaymentMethodId })
  .partial()
  .refine((data) => Object.keys(data).length > 0, 'Choose an option first.')

export const ActivatePlanInput = z.object({
  payment: PaymentMethodId,
  consent: z.boolean().refine(Boolean, 'Confirm this to activate your plan.'),
})

export const CategoryInput = z.object({ category: CategoryId })

export const NewServiceInput = z.object({
  name: z.string().trim().min(2, 'Enter the service name.').max(80, 'Use 80 characters or fewer.'),
  durationMinutes: z
    .number('Enter the length in minutes.')
    .int('Use whole minutes.')
    .min(5, 'Use at least 5 minutes.')
    .max(720, 'Use 720 minutes or fewer.'),
  details: z.string().trim().min(2, 'Say where or how, e.g. home or clinic.').max(80, 'Use 80 characters or fewer.'),
  price: z.number('Enter a price in naira.').int('Use whole naira.').min(1, 'Enter a price in naira.').max(10_000_000, 'That price is too high.'),
})

export const ServicesInput = z.object({ offered: z.record(id, z.boolean()) })
export const AvailabilityInput = z.object({ available: z.record(DayId, z.boolean()) })
export const OnlineInput = z.object({ online: z.boolean() })

export const AdvanceBookingInput = z.object({
  /** The stage the professional is looking at, so a repeated tap cannot skip a stage. */
  from: BookingStage.exclude(['completed']),
  careNotes: z.string().trim().max(2000, 'Use 2,000 characters or fewer.').optional(),
  nextSteps: z.array(NextStep).max(3).optional(),
})

export type SignupInput = z.infer<typeof SignupInput>
export type LoginInput = z.infer<typeof LoginInput>
export type OnboardingInput = z.infer<typeof OnboardingInput>
export type ActivatePlanInput = z.infer<typeof ActivatePlanInput>
export type CategoryInput = z.infer<typeof CategoryInput>
export type NewServiceInput = z.infer<typeof NewServiceInput>
export type ServicesInput = z.infer<typeof ServicesInput>
export type AvailabilityInput = z.infer<typeof AvailabilityInput>
export type OnlineInput = z.infer<typeof OnlineInput>
export type AdvanceBookingInput = z.infer<typeof AdvanceBookingInput>

// Responses

export const ApiErrorBody = z.object({
  error: z.object({ message: z.string(), fields: z.record(z.string(), z.string()).optional() }),
})

export const Session = z.object({
  user: z.object({ id, fullName: z.string(), firstName: z.string(), initials: z.string(), email: z.string(), phone: z.string() }),
  hasPlan: z.boolean(),
  isProfessional: z.boolean(),
})

export const Onboarding = z.object({
  recipient: RecipientId,
  plan: PlanId,
  frequency: FrequencyId,
  payment: PaymentMethodId,
  nextStep: z.enum(['who', 'plan', 'frequency', 'payment']),
  /** Per contribution, for the current plan and frequency. */
  amount,
})

export const MemberPlan = z.object({
  id,
  plan: PlanId,
  recipient: RecipientId,
  frequency: FrequencyId,
  payment: PaymentMethodId,
  amount,
  status: z.enum(['pending', 'active']),
  paymentConfirmed: z.boolean(),
  enrolmentConfirmed: z.boolean(),
  nextContributionAt: isoDate.nullable(),
  renewsAt: isoDate.nullable(),
  /** Percent of the way to the next health level. */
  levelProgress: z.number().min(0).max(100),
  /** Whether contributions are collected automatically. Always false for manual contributions. */
  recurring: z.boolean(),
  /** A change of plan that the HMO partner has not confirmed yet. */
  requestedPlan: PlanId.nullable(),
})

export const Contribution = z.object({ id, date: isoDate, amount, method: PaymentMethodId, status: z.enum(['processing', 'successful', 'failed']) })

export const Dashboard = z.object({
  plan: MemberPlan.nullable(),
  beneficiaries: z.array(z.object({ id, name: z.string(), initials: z.string(), status: z.enum(['pending', 'active']) })),
  contributions: z.array(Contribution),
  unreadNotifications: z.number().int(),
})

const DocumentStatus = z.enum(['missing', 'in_review', 'verified', 'rejected'])

export const ProDocuments = z.object({
  documents: z.array(z.object({ type: DocumentType, fileName: z.string().nullable(), status: DocumentStatus })),
  received: z.boolean(),
  approved: z.boolean(),
  verificationWorkingDays: z.number().int().nullable(),
})

export const SetupStepId = z.enum(['category', 'documents', 'verification', 'profile', 'services', 'availability', 'payout'])

export const ProSetup = z.object({
  category: CategoryId.nullable(),
  filesUploaded: z.number().int(),
  verification: z.enum(['not_started', 'in_review', 'approved']),
  done: z.array(SetupStepId),
  minutesLeft: z.number().int(),
})

export const ProServices = z.object({
  services: z.array(
    z.object({ id, name: z.string(), durationMinutes: z.number().int(), details: z.string(), price: z.number().int(), offered: z.boolean() }),
  ),
  baseCity: z.string().nullable(),
  /** Extra charge per distance band. Null until the professional sets it. */
  travelCharges: z.object({ upTo5: amount, upTo15: amount, upTo30: amount }),
})

export const ProAvailability = z.object({
  days: z.array(z.object({ day: DayId, available: z.boolean(), start: z.string(), end: z.string() })),
  breakMinutes: z.number().int(),
})

const BookingSummary = z.object({
  id,
  service: z.string(),
  customerName: z.string(),
  customerFirstName: z.string(),
  customerInitials: z.string(),
  area: z.string(),
  distanceKm: z.number(),
  scheduledFor: isoDate,
  durationMinutes: z.number().int(),
  price: z.number().int(),
  commission: amount,
  net: amount,
})

export const ProHome = z.object({
  firstName: z.string(),
  online: z.boolean(),
  request: BookingSummary.extend({ respondBy: isoDate }).nullable(),
  schedule: z.array(BookingSummary),
  week: z.object({ net: amount, completed: z.number().int() }),
})

export const Booking = BookingSummary.extend({
  reference: z.string(),
  stage: BookingStage,
  address: z.string(),
  travelMinutes: z.number().int(),
  customerNote: z.string(),
  careNotes: z.string(),
  nextSteps: z.array(NextStep),
})

const Payout = z.object({
  id,
  date: isoDate.nullable(),
  status: z.enum(['scheduled', 'paid']),
  reference: z.string().nullable(),
  bookings: z.number().int(),
  net: amount,
})

export const ProEarnings = z.object({
  nextPayout: Payout.nullable(),
  payoutAccount: z.object({ bank: z.string(), last4: z.string() }).nullable(),
  pending: amount,
  paidThisMonth: amount,
  bookings: z.array(BookingSummary.extend({ completedAt: isoDate, paid: z.boolean() })),
  payouts: z.array(Payout),
  commissionPercent: z.number().nullable(),
  payoutWeekday: z.number().int().min(0).max(6).nullable(),
})

export const Review = z.object({
  id,
  author: z.string(),
  stars: z.number().int().min(1).max(5),
  text: z.string(),
  service: z.string(),
  date: isoDate,
  reply: z.string().nullable(),
})

export const ProReviews = z.object({
  profile: z.object({
    displayName: z.string(),
    initials: z.string(),
    category: CategoryId.nullable(),
    headline: z.string().nullable(),
    city: z.string().nullable(),
    verified: z.boolean(),
    sample: z.boolean(),
    photoPath: z.string().nullable(),
  }),
  stats: z.object({
    rating: z.number().nullable(),
    reviews: z.number().int(),
    bookings: z.number().int(),
    favourites: z.number().int(),
    repeatCustomers: z.number().int(),
  }),
  reviews: z.array(Review),
})

export type Session = z.infer<typeof Session>
export type Onboarding = z.infer<typeof Onboarding>
export type MemberPlan = z.infer<typeof MemberPlan>
export type Dashboard = z.infer<typeof Dashboard>
export type ProDocuments = z.infer<typeof ProDocuments>
export type SetupStepId = z.infer<typeof SetupStepId>
export type ProSetup = z.infer<typeof ProSetup>
export type ProServices = z.infer<typeof ProServices>
export type ProAvailability = z.infer<typeof ProAvailability>
export type BookingSummary = z.infer<typeof BookingSummary>
export type ProHome = z.infer<typeof ProHome>
export type Booking = z.infer<typeof Booking>
export type Payout = z.infer<typeof Payout>
export type ProEarnings = z.infer<typeof ProEarnings>
export type ProReviews = z.infer<typeof ProReviews>

// Account and support

export const ForgotPasswordInput = z.object({ email })

const passwordPair = { password: newPassword, confirmPassword: z.string().min(1, 'Re-enter your password.') }
const passwordsMatch = (data: { password: string; confirmPassword: string }) => data.password === data.confirmPassword
const mismatch = { path: ['confirmPassword'], message: 'The passwords do not match.' }

export const ResetPasswordInput = z.object({ token: z.string().min(1).max(200), ...passwordPair }).refine(passwordsMatch, mismatch)
export const ChangePasswordInput = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password.').max(128), ...passwordPair })
  .refine(passwordsMatch, mismatch)
export const ProfileInput = z.object({ fullName, phone })

export const Notifications = z.object({
  notifications: z.array(z.object({ id, message: z.string(), link: z.string().nullable(), read: z.boolean(), createdAt: isoDate })),
})

export const SupportTopic = z.enum(['general', 'payment', 'plan', 'cancel', 'beneficiary', 'claim', 'booking', 'category', 'account'])
const message = z.string().trim().min(10, 'Tell us a little more, at least 10 characters.').max(2000, 'Use 2,000 characters or fewer.')

export const SupportInput = z.object({ topic: SupportTopic, message, reference: z.string().trim().max(40).optional() })
/** Sent from the public contact page, without an account. */
export const ContactInput = z.object({ fullName, email, message })
export const SupportRequests = z.object({
  requests: z.array(
    z.object({
      id,
      number: z.string(),
      topic: SupportTopic,
      message: z.string(),
      reference: z.string().nullable(),
      status: z.enum(['open', 'answered']),
      reply: z.string().nullable(),
      createdAt: isoDate,
    }),
  ),
})

// Managing a plan

export const ChangeFrequencyInput = z.object({ frequency: FrequencyId })
export const RecurringInput = z.object({ recurring: z.boolean() })
export const ChangePaymentInput = z.object({
  payment: PaymentMethodId,
  consent: z.boolean().refine(Boolean, 'Confirm this to change how you contribute.'),
})
export const ChangePlanInput = z.object({ plan: PlanId })
export const Contributions = z.object({ contributions: z.array(Contribution) })

// People, health cards and claims

export const Relationship = z.enum(['self', 'parent', 'spouse', 'child', 'sibling', 'relative', 'friend', 'other'])

const pastDate = (missing: string) =>
  z.iso.date(missing).refine((value) => value >= '1900-01-01' && Date.parse(value) <= Date.now(), 'Use a date in the past.')

export const BeneficiaryInput = z.object({
  name: z.string().trim().min(2, 'Enter their full name.').max(100, 'Use 100 characters or fewer.'),
  relationship: Relationship,
  dateOfBirth: pastDate('Enter their date of birth.'),
  phone: z.union([z.literal(''), phone]),
})

export const Beneficiary = z.object({
  id,
  name: z.string(),
  initials: z.string(),
  status: z.enum(['pending', 'active']),
  relationship: Relationship.nullable(),
  dateOfBirth: z.string().nullable(),
  phone: z.string().nullable(),
  addedAt: isoDate,
})
export const Beneficiaries = z.object({ beneficiaries: z.array(Beneficiary) })

export const HealthCards = z.object({
  plan: PlanId.nullable(),
  cards: z.array(
    z.object({
      id,
      name: z.string(),
      initials: z.string(),
      status: z.enum(['pending', 'active']),
      /** Null until cover is active. */
      memberNumber: z.string().nullable(),
      token: z.string().nullable(),
      renewsAt: isoDate.nullable(),
    }),
  ),
})

/** What a provider sees after scanning a card. Kept to what they need to recognise the person. */
export const CardCheck = z.object({ name: z.string(), initials: z.string(), memberNumber: z.string(), plan: PlanId, active: z.boolean(), checkedAt: isoDate })

export const ClaimInput = z.object({
  beneficiaryId: id,
  provider: z.string().trim().min(2, 'Enter the hospital, clinic or pharmacy.').max(100, 'Use 100 characters or fewer.'),
  serviceDate: pastDate('Enter the date of care.'),
  amount: z.number('Enter the amount in naira.').int('Use whole naira.').min(1, 'Enter the amount in naira.').max(100_000_000, 'That amount is too high.'),
  description: z.string().trim().min(5, 'Say what the care was for.').max(1000, 'Use 1,000 characters or fewer.'),
})
export const Claims = z.object({
  claims: z.array(
    z.object({
      id,
      reference: z.string(),
      beneficiaryName: z.string(),
      provider: z.string(),
      serviceDate: z.string(),
      amount: z.number().int(),
      description: z.string(),
      status: z.enum(['submitted', 'approved', 'declined']),
      submittedAt: isoDate,
    }),
  ),
})

// Group health

export const GroupType = z.enum(['church', 'mosque', 'company', 'cooperative', 'school', 'ngo', 'association', 'other'])
export const GroupInput = z.object({
  name: z.string().trim().min(2, 'Enter the group name.').max(80, 'Use 80 characters or fewer.'),
  type: GroupType,
})
export const Groups = z.object({
  /** The group this person runs. */
  owned: z
    .object({
      id,
      name: z.string(),
      type: GroupType,
      inviteCode: z.string(),
      members: z.array(
        z.object({ id, name: z.string(), initials: z.string(), plan: z.enum(['none', 'pending', 'active']), joinedAt: isoDate }),
      ),
    })
    .nullable(),
  joined: z.array(z.object({ id, name: z.string(), type: GroupType, organiser: z.string() })),
})
export const GroupInvite = z.object({ name: z.string(), type: GroupType, organiser: z.string() })

// Find Care professionals

export const Language = z.enum(['English', 'Yoruba', 'Igbo', 'Hausa', 'Nigerian Pidgin', 'Fulfulde', 'Kanuri', 'Tiv', 'Ijaw', 'French'])
export const ProProfileInput = z.object({
  title: z.string().trim().max(20, 'Use 20 characters or fewer.'),
  headline: z.string().trim().min(2, 'Say what you do, e.g. Home nursing.').max(60, 'Use 60 characters or fewer.'),
  bio: z.string().trim().min(20, 'Write at least 20 characters.').max(600, 'Use 600 characters or fewer.'),
  languages: z.array(Language).min(1, 'Choose at least one language.'),
  city: z.string().trim().min(2, 'Enter your city or town.').max(60, 'Use 60 characters or fewer.'),
})
export const ProProfile = z.object({
  displayName: z.string(),
  initials: z.string(),
  category: CategoryId.nullable(),
  title: z.string().nullable(),
  headline: z.string().nullable(),
  bio: z.string().nullable(),
  languages: z.array(Language),
  city: z.string().nullable(),
  verified: z.boolean(),
  photoPath: z.string().nullable(),
})

const charge = z.number('Enter 0 for no charge.').int('Use whole naira.').min(0, 'Enter 0 for no charge.').max(1_000_000, 'That charge is too high.')
export const TravelInput = z.object({
  baseCity: z.string().trim().min(2, 'Enter your city or town.').max(60, 'Use 60 characters or fewer.'),
  upTo5: charge,
  upTo15: charge,
  upTo30: charge,
})

export const TimeOffInput = z
  .object({
    start: z.iso.date('Choose the first day.'),
    end: z.iso.date('Choose the last day.'),
    reason: z.string().trim().max(60, 'Use 60 characters or fewer.'),
  })
  .refine((data) => data.end >= data.start, { path: ['end'], message: 'The last day must be on or after the first.' })
export const ProTimeOff = z.object({ timeOff: z.array(z.object({ id, start: z.string(), end: z.string(), reason: z.string() })) })

export const ProBookings = z.object({ bookings: z.array(BookingSummary.extend({ reference: z.string(), stage: BookingStage })) })

export const MessageInput = z.object({ text: z.string().trim().min(1, 'Write a message first.').max(1000, 'Use 1,000 characters or fewer.') })
export const BookingMessages = z.object({
  customerName: z.string(),
  customerFirstName: z.string(),
  customerInitials: z.string(),
  service: z.string(),
  reference: z.string(),
  /** Closed once the booking is completed. */
  open: z.boolean(),
  messages: z.array(z.object({ id, from: z.enum(['professional', 'customer']), text: z.string(), sentAt: isoDate })),
})

export const ReplyInput = z.object({ reply: z.string().trim().min(2, 'Write a reply first.').max(600, 'Use 600 characters or fewer.') })
export const ProAllReviews = z.object({ reviews: z.array(Review) })

/** Bank details are only ever typed into the payment provider's own form, so the API returns a link to it. */
export const ProPayoutAccount = z.object({
  account: z.object({ bank: z.string(), last4: z.string() }).nullable(),
  setupUrl: z.string().nullable(),
})

export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>
export type ProfileInput = z.infer<typeof ProfileInput>
export type Notifications = z.infer<typeof Notifications>
export type SupportTopic = z.infer<typeof SupportTopic>
export type SupportInput = z.infer<typeof SupportInput>
export type ContactInput = z.infer<typeof ContactInput>
export type SupportRequests = z.infer<typeof SupportRequests>
export type ChangeFrequencyInput = z.infer<typeof ChangeFrequencyInput>
export type RecurringInput = z.infer<typeof RecurringInput>
export type ChangePaymentInput = z.infer<typeof ChangePaymentInput>
export type ChangePlanInput = z.infer<typeof ChangePlanInput>
export type Contribution = z.infer<typeof Contribution>
export type Contributions = z.infer<typeof Contributions>
export type Relationship = z.infer<typeof Relationship>
export type BeneficiaryInput = z.infer<typeof BeneficiaryInput>
export type Beneficiary = z.infer<typeof Beneficiary>
export type Beneficiaries = z.infer<typeof Beneficiaries>
export type HealthCards = z.infer<typeof HealthCards>
export type CardCheck = z.infer<typeof CardCheck>
export type ClaimInput = z.infer<typeof ClaimInput>
export type Claims = z.infer<typeof Claims>
export type GroupType = z.infer<typeof GroupType>
export type GroupInput = z.infer<typeof GroupInput>
export type Groups = z.infer<typeof Groups>
export type GroupInvite = z.infer<typeof GroupInvite>
export type Language = z.infer<typeof Language>
export type Review = z.infer<typeof Review>
export type ProProfileInput = z.infer<typeof ProProfileInput>
export type ProProfile = z.infer<typeof ProProfile>
export type TravelInput = z.infer<typeof TravelInput>
export type TimeOffInput = z.infer<typeof TimeOffInput>
export type ProTimeOff = z.infer<typeof ProTimeOff>
export type ProBookings = z.infer<typeof ProBookings>
export type MessageInput = z.infer<typeof MessageInput>
export type BookingMessages = z.infer<typeof BookingMessages>
export type ReplyInput = z.infer<typeof ReplyInput>
export type ProAllReviews = z.infer<typeof ProAllReviews>
export type ProPayoutAccount = z.infer<typeof ProPayoutAccount>

// Business settings: prices, partners and company details, kept in the database

const text = (max: number) => z.string().trim().min(1).max(max)

export const BusinessSettings = z.object({
  /** Naira per contribution, by plan then frequency. */
  planAmounts: z.partialRecord(PlanId, z.partialRecord(FrequencyId, z.number().int().positive())),
  /** What each plan covers, from the HMO partner's approved terms. */
  benefits: z.partialRecord(PlanId, z.array(text(200)).max(30)),
  /** What a member needs to do to reach each plan's level. */
  levelRequirements: z.partialRecord(PlanId, text(200)),
  hmoPartner: text(100).nullable(),
  /** Naira per bank debit. 0 means there is no fee. */
  bankDebitFee: z.number().int().min(0).nullable(),
  commissionPercent: z.number().min(0).max(100).nullable(),
  /** 0 = Sunday ... 6 = Saturday */
  payoutWeekday: z.number().int().min(0).max(6).nullable(),
  verificationWorkingDays: z.number().int().positive().nullable(),
  company: z.object({ name: text(100), registrationNumber: text(50), address: text(200) }).nullable(),
  support: z.object({ phone: text(30), email: z.email(), hours: text(100) }).nullable(),
  /** True for made-up development values. They are ignored in production. */
  sample: z.boolean(),
})
export type BusinessSettings = z.infer<typeof BusinessSettings>
