import type { Response } from 'express'
import { ObjectId } from 'mongodb'
import { DayId, DocumentType, type BookingSummary, type ProSetup, type Review, type SetupStepId } from './contract.ts'
import { db, type BookingDoc, type Professional, type Review as ReviewDoc } from './db.ts'
import { initials, withoutSurname } from './names.ts'
import type { Settings } from './settings.ts'
import { localDate } from './time.ts'

/** Uploading these starts verification. All four documents must be verified before going live. */
const CORE_DOCUMENTS: DocumentType[] = ['governmentId', 'licence', 'qualification']

/** Loaded with the professional, for the same request. */
export const proSettings = (res: Response) => res.locals.settings as Settings

/** The signed-in professional. Set by the first middleware in routes/pro.ts. */
export const pro = (res: Response) => res.locals.professional as Professional

export async function updatePro(res: Response, set: Partial<Professional>) {
  const updated = await db.professionals.findOneAndUpdate({ _id: pro(res)._id }, { $set: set }, { returnDocument: 'after' })
  return updated!
}

export const newProfessional = (userId: ObjectId): Professional => ({
  _id: userId,
  category: null,
  documents: {},
  services: [],
  servicesSavedAt: null,
  travelCharges: { upTo5: null, upTo15: null, upTo30: null },
  days: DayId.options.map((day) => ({
    day,
    available: day !== 'sun',
    start: day === 'sat' ? '10:00' : '08:00',
    end: day === 'fri' ? '15:00' : day === 'sat' ? '14:00' : '17:00',
  })),
  availabilitySavedAt: null,
  breakMinutes: 30,
  online: false,
  title: null,
  headline: null,
  city: null,
  payoutAccount: null,
  stats: { rating: null, reviews: 0, bookings: 0, favourites: 0, repeatCustomers: 0 },
  sample: false,
  bio: null,
  languages: [],
  photo: null,
  timeOff: [],
  createdAt: new Date(),
})

const isUploaded = (pro: Professional, type: DocumentType) => {
  const document = pro.documents[type]
  return document !== undefined && document.status !== 'rejected'
}

export const documentsReceived = (pro: Professional) => CORE_DOCUMENTS.every((type) => isUploaded(pro, type))
export const isApproved = (pro: Professional) => DocumentType.options.every((type) => pro.documents[type]?.status === 'verified')

const STEP_MINUTES: Record<SetupStepId, number> = { category: 1, documents: 5, verification: 0, profile: 5, services: 4, availability: 3, payout: 3 }

export function describeSetup(pro: Professional): ProSetup {
  const received = documentsReceived(pro)
  const complete: Record<SetupStepId, boolean> = {
    category: pro.category !== null,
    documents: received,
    // The professional's part is finished once the documents are in; the check itself is ours.
    verification: received,
    profile: pro.headline !== null,
    services: pro.servicesSavedAt !== null,
    availability: pro.availabilitySavedAt !== null,
    payout: pro.payoutAccount !== null,
  }
  const steps = Object.keys(complete) as SetupStepId[]
  return {
    category: pro.category,
    filesUploaded: DocumentType.options.filter((type) => isUploaded(pro, type)).length,
    verification: isApproved(pro) ? 'approved' : received ? 'in_review' : 'not_started',
    done: steps.filter((step) => complete[step]),
    minutesLeft: steps.reduce((total, step) => total + (complete[step] ? 0 : STEP_MINUTES[step]), 0),
  }
}

export function money(booking: BookingDoc) {
  if (booking.commissionPercent === null) return { price: booking.price, commission: null, net: null }
  const commission = Math.round((booking.price * booking.commissionPercent) / 100)
  return { price: booking.price, commission, net: booking.price - commission }
}

/** Null as soon as one figure is unknown, so a partial total is never shown as the full one. */
export function totalNet(bookings: BookingDoc[]) {
  return bookings.reduce<number | null>((total, booking) => {
    const { net } = money(booking)
    return total === null || net === null ? null : total + net
  }, 0)
}

export function summariseBooking(booking: BookingDoc): BookingSummary {
  return {
    id: booking._id.toHexString(),
    service: booking.service,
    customerName: booking.customerName,
    customerFirstName: withoutSurname(booking.customerName),
    customerInitials: initials(booking.customerName),
    area: booking.area,
    distanceKm: booking.distanceKm,
    scheduledFor: booking.scheduledFor.toISOString(),
    durationMinutes: booking.durationMinutes,
    ...money(booking),
  }
}

export const displayName = (professional: Professional, fullName: string) => (professional.title ? `${fullName}, ${professional.title}` : fullName)

/** Changes with every new photo, so browsers never show an old one. */
export const photoPath = ({ photo }: Professional) => (photo ? `/pro/photo?v=${photo.fileId.toHexString()}` : null)

export const isDayOff = ({ timeOff = [] }: Professional, date: Date) => {
  const day = localDate(date)
  return timeOff.some(({ start, end }) => start <= day && day <= end)
}

export const describeReview = ({ _id, author, stars, text, service, date, reply }: ReviewDoc): Review => ({
  id: _id.toHexString(),
  author,
  stars,
  text,
  service,
  date: date.toISOString(),
  reply: reply ?? null,
})
