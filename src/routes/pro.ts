import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { Router, type Response } from 'express'
import { ObjectId } from 'mongodb'
import { currentUser, requireUser } from '../auth.ts'
import {
  AdvanceBookingInput,
  AvailabilityInput,
  Booking,
  BookingStage,
  CategoryInput,
  DocumentType,
  NewServiceInput,
  OnlineInput,
  ProAvailability,
  ProDocuments,
  ProEarnings,
  ProHome,
  ProReviews,
  ProServices,
  ProSetup,
  ServicesInput,
  type Payout,
} from '../contract.ts'
import { db, documentFiles, type BookingDoc, type PayoutDoc, type Professional } from '../db.ts'
import { HttpError, idParam, parseBody, send } from '../http.ts'
import { firstName, initials } from '../names.ts'
import {
  describeReview,
  describeSetup,
  displayName,
  documentsReceived,
  isApproved,
  isDayOff,
  newProfessional,
  photoPath,
  pro,
  proSettings,
  summariseBooking,
  totalNet,
  updatePro,
} from '../professionals.ts'
import { getSettings } from '../settings.ts'
import { DAY, MINUTE, nextWeekday, startOfDay, startOfMonth, startOfWeek } from '../time.ts'
import { detectType, upload } from '../uploads.ts'
import { proProfileRoutes } from './proProfile.ts'

export const proRoutes = Router()

// Any signed-in user can become a professional: the profile is saved when they choose a category.
proRoutes.use(requireUser, async (_req, res, next) => {
  const userId = currentUser(res)._id
  const [saved, settings] = await Promise.all([db.professionals.findOne({ _id: userId }), getSettings()])
  res.locals.professional = saved ?? newProfessional(userId)
  res.locals.settings = settings
  next()
})

proRoutes.get('/setup', (_req, res) => send(res, ProSetup, describeSetup(pro(res))))

proRoutes.put('/category', async (req, res) => {
  const { category } = parseBody(CategoryInput, req)
  const { category: _, ...defaults } = pro(res)
  await db.professionals.updateOne({ _id: defaults._id }, { $set: { category }, $setOnInsert: defaults }, { upsert: true })
  send(res, ProSetup, describeSetup({ ...pro(res), category }))
})

// Everything below changes or shows a saved profile.
proRoutes.use((_req, res, next) => {
  if (pro(res).category === null) throw new HttpError(409, 'Choose your category first.')
  next()
})

const describeDocuments = (res: Response, professional: Professional): ProDocuments => ({
  documents: DocumentType.options.map((type) => {
    const document = professional.documents[type]
    return { type, fileName: document?.fileName ?? null, status: document?.status ?? 'missing' }
  }),
  received: documentsReceived(professional),
  approved: isApproved(professional),
  verificationWorkingDays: proSettings(res).verificationWorkingDays,
})

proRoutes.get('/documents', (_req, res) => send(res, ProDocuments, describeDocuments(res, pro(res))))

proRoutes.post('/documents/:type', upload.single('file'), async (req, res) => {
  const type = DocumentType.safeParse(req.params.type)
  if (!type.success) throw new HttpError(404, 'Not found.')
  if (!req.file) throw new HttpError(400, 'Choose a file to upload.')
  const contentType = detectType(req.file.buffer)
  if (!contentType) throw new HttpError(415, 'Upload a PDF, JPG or PNG file.')

  const previous = pro(res).documents[type.data]
  if (previous?.status === 'verified') throw new HttpError(409, 'This document is already verified.')

  const professionalId = pro(res)._id
  const fileName = req.file.originalname.slice(0, 200)
  const file = documentFiles.openUploadStream(fileName, { metadata: { professionalId, type: type.data, contentType } })
  await pipeline(Readable.from([req.file.buffer]), file)
  const updated = await db.professionals.findOneAndUpdate(
    { _id: professionalId, [`documents.${type.data}.status`]: { $ne: 'verified' } },
    { $set: { [`documents.${type.data}`]: { fileId: file.id, fileName, status: 'in_review', uploadedAt: new Date() } } },
    { returnDocument: 'after' },
  )
  const unused = updated ? previous?.fileId : file.id
  if (unused) await documentFiles.delete(unused).catch((error) => console.error('Could not delete an old document', error))
  if (!updated) throw new HttpError(409, 'This document is already verified.')
  send(res.status(201), ProDocuments, describeDocuments(res, updated))
})

const describeServices = (professional: Professional): ProServices => ({
  services: professional.services.map(({ _id, ...service }) => ({ id: _id.toHexString(), ...service })),
  baseCity: professional.city,
  travelCharges: professional.travelCharges,
})

proRoutes.get('/services', (_req, res) => send(res, ProServices, describeServices(pro(res))))

proRoutes.post('/services', async (req, res) => {
  const service = parseBody(NewServiceInput, req)
  const updated = await db.professionals.findOneAndUpdate(
    { _id: pro(res)._id, 'services.49': { $exists: false } },
    { $push: { services: { _id: new ObjectId(), ...service, offered: true } } },
    { returnDocument: 'after' },
  )
  if (!updated) throw new HttpError(409, 'You can list up to 50 services.')
  send(res.status(201), ProServices, describeServices(updated))
})

proRoutes.put('/services', async (req, res) => {
  const { offered } = parseBody(ServicesInput, req)
  const services = pro(res).services.map((service) => ({ ...service, offered: offered[service._id.toHexString()] ?? service.offered }))
  if (!services.some((service) => service.offered)) throw new HttpError(400, 'Offer at least one service so customers can book you.')
  // Set each switch by id so a service added at the same moment is not lost.
  await db.professionals.bulkWrite([
    ...services.map((service) => ({
      updateOne: { filter: { _id: pro(res)._id, 'services._id': service._id }, update: { $set: { 'services.$.offered': service.offered } } },
    })),
    { updateOne: { filter: { _id: pro(res)._id }, update: { $set: { servicesSavedAt: new Date() } } } },
  ])
  send(res, ProServices, describeServices({ ...pro(res), services }))
})

const describeAvailability = ({ days, breakMinutes }: Professional): ProAvailability => ({ days, breakMinutes })

proRoutes.get('/availability', (_req, res) => send(res, ProAvailability, describeAvailability(pro(res))))

proRoutes.put('/availability', async (req, res) => {
  const { available } = parseBody(AvailabilityInput, req)
  const days = pro(res).days.map((day) => ({ ...day, available: available[day.day] }))
  send(res, ProAvailability, describeAvailability(await updatePro(res, { days, availabilitySavedAt: new Date() })))
})

proRoutes.get('/home', async (_req, res) => {
  const { _id: professionalId, online } = pro(res)
  const now = new Date()
  const today = startOfDay(now)
  const [request, schedule, completed] = await Promise.all([
    online ? db.bookings.findOne({ professionalId, status: 'requested', respondBy: { $gt: now } }, { sort: { respondBy: 1 } }) : null,
    db.bookings
      .find({
        professionalId,
        status: { $in: ['confirmed', 'on_the_way', 'in_care'] },
        scheduledFor: { $gte: today, $lt: new Date(today.getTime() + DAY) },
      })
      .sort({ scheduledFor: 1 })
      .toArray(),
    db.bookings.find({ professionalId, status: 'completed', completedAt: { $gte: startOfWeek(now) } }).toArray(),
  ])
  send(res, ProHome, {
    firstName: firstName(currentUser(res).fullName),
    online,
    request: request && { ...summariseBooking(request), respondBy: request.respondBy.toISOString() },
    schedule: schedule.map(summariseBooking),
    week: { net: totalNet(completed), completed: completed.length },
  })
})

proRoutes.put('/online', async (req, res) => {
  const { online } = parseBody(OnlineInput, req)
  if (online && !isApproved(pro(res))) throw new HttpError(403, 'You can go online once your documents are verified.')
  await updatePro(res, { online })
  res.status(204).end()
})

const describeBooking = (booking: BookingDoc): Booking => ({
  ...summariseBooking(booking),
  reference: booking.reference,
  stage: BookingStage.parse(booking.status),
  address: booking.address,
  travelMinutes: booking.travelMinutes,
  customerNote: booking.customerNote,
  careNotes: booking.careNotes,
  nextSteps: booking.nextSteps,
})

proRoutes.get('/bookings/:id', async (req, res) => {
  // The address and note stay hidden until the booking is accepted.
  const booking = await db.bookings.findOne({ _id: idParam(req), professionalId: pro(res)._id, status: { $in: BookingStage.options } })
  if (!booking) throw new HttpError(404, 'We could not find that booking.')
  send(res, Booking, describeBooking(booking))
})

proRoutes.post('/bookings/:id/accept', async (req, res) => {
  const { _id: professionalId, breakMinutes } = pro(res)
  const open = { _id: idParam(req), professionalId, status: 'requested' as const, respondBy: { $gt: new Date() } }
  const request = await db.bookings.findOne(open)
  if (!request) throw new HttpError(409, 'This request is no longer available.')

  if (isDayOff(pro(res), request.scheduledFor)) throw new HttpError(409, 'You have time off that day. Remove it before accepting.')

  const buffer = breakMinutes * MINUTE
  const start = request.scheduledFor.getTime() - buffer
  const end = request.scheduledFor.getTime() + request.durationMinutes * MINUTE + buffer
  const nearby = await db.bookings
    .find({
      professionalId,
      status: { $in: ['confirmed', 'on_the_way', 'in_care'] },
      scheduledFor: { $gt: new Date(start - DAY), $lt: new Date(end) },
    })
    .toArray()
  if (nearby.some((booking) => booking.scheduledFor.getTime() + booking.durationMinutes * MINUTE > start)) {
    throw new HttpError(409, 'This clashes with another booking in your schedule.')
  }

  const accepted = await db.bookings.findOneAndUpdate(open, { $set: { status: 'confirmed' } }, { returnDocument: 'after' })
  if (!accepted) throw new HttpError(409, 'This request is no longer available.')
  send(res, Booking, describeBooking(accepted))
})

proRoutes.post('/bookings/:id/decline', async (req, res) => {
  const { matchedCount } = await db.bookings.updateOne(
    { _id: idParam(req), professionalId: pro(res)._id, status: 'requested' },
    { $set: { status: 'declined' } },
  )
  if (matchedCount === 0) throw new HttpError(409, 'This request is no longer available.')
  res.status(204).end()
})

/** The open payout that newly completed bookings join. */
async function openPayout(professionalId: ObjectId, payoutWeekday: number | null) {
  const payout = await db.payouts.findOneAndUpdate(
    { professionalId, status: 'scheduled' },
    {
      $setOnInsert: {
        date: payoutWeekday === null ? null : nextWeekday(new Date(), payoutWeekday),
        reference: null,
        paidAt: null,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
  return payout!
}

proRoutes.post('/bookings/:id/advance', async (req, res) => {
  const { from, careNotes, nextSteps } = parseBody(AdvanceBookingInput, req)
  const professionalId = pro(res)._id
  const next = BookingStage.options[BookingStage.options.indexOf(from) + 1]
  const finishing = next === 'completed'
  const current = { _id: idParam(req), professionalId, status: from }
  if (!(await db.bookings.findOne(current, { projection: { _id: 1 } }))) throw new HttpError(409, 'This booking has already moved on. Refresh to see it.')

  const booking = await db.bookings.findOneAndUpdate(
    current,
    {
      $set: {
        status: next,
        ...(from === 'in_care' && { careNotes: careNotes ?? '', nextSteps: nextSteps ?? [] }),
        ...(finishing && { completedAt: new Date(), payoutId: (await openPayout(professionalId, proSettings(res).payoutWeekday))._id }),
      },
    },
    { returnDocument: 'after' },
  )
  if (!booking) throw new HttpError(409, 'This booking has already moved on. Refresh to see it.')
  if (finishing) await db.professionals.updateOne({ _id: professionalId }, { $inc: { 'stats.bookings': 1 } })
  send(res, Booking, describeBooking(booking))
})

proRoutes.get('/earnings', async (_req, res) => {
  const { _id: professionalId, payoutAccount } = pro(res)
  const [bookings, payouts] = await Promise.all([
    db.bookings.find({ professionalId, status: 'completed' }).sort({ completedAt: -1 }).toArray(),
    db.payouts.find({ professionalId }).toArray(),
  ])
  const payoutById = new Map(payouts.map((payout) => [payout._id.toHexString(), payout]))
  const payoutOf = (booking: BookingDoc) => (booking.payoutId ? payoutById.get(booking.payoutId.toHexString()) : undefined)
  const isPaid = (booking: BookingDoc) => payoutOf(booking)?.status === 'paid'
  const monthStart = startOfMonth(new Date())

  const describePayout = (payout: PayoutDoc): Payout => {
    const included = bookings.filter((booking) => booking.payoutId?.equals(payout._id))
    return {
      id: payout._id.toHexString(),
      date: payout.date?.toISOString() ?? null,
      status: payout.status,
      reference: payout.reference,
      bookings: included.length,
      net: totalNet(included),
    }
  }
  // The open payout first, then the most recent.
  const described = payouts
    .sort((a, b) => Number(b.status === 'scheduled') - Number(a.status === 'scheduled') || (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
    .map(describePayout)

  send(res, ProEarnings, {
    nextPayout: described.find((payout) => payout.status === 'scheduled') ?? null,
    payoutAccount,
    pending: totalNet(bookings.filter((booking) => !isPaid(booking))),
    paidThisMonth: totalNet(bookings.filter((booking) => isPaid(booking) && (payoutOf(booking)!.paidAt ?? new Date(0)) >= monthStart)),
    bookings: bookings
      .slice(0, 20)
      .map((booking) => ({ ...summariseBooking(booking), completedAt: booking.completedAt!.toISOString(), paid: isPaid(booking) })),
    payouts: described.slice(0, 20),
    commissionPercent: proSettings(res).commissionPercent,
    payoutWeekday: proSettings(res).payoutWeekday,
  })
})

proRoutes.get('/reviews', async (_req, res) => {
  const professional = pro(res)
  const { fullName } = currentUser(res)
  const reviews = await db.reviews.find({ professionalId: professional._id }).sort({ date: -1 }).limit(2).toArray()
  send(res, ProReviews, {
    profile: {
      displayName: displayName(professional, fullName),
      initials: initials(fullName),
      category: professional.category,
      headline: professional.headline,
      city: professional.city,
      verified: isApproved(professional),
      sample: professional.sample,
      photoPath: photoPath(professional),
    },
    stats: professional.stats,
    reviews: reviews.map(describeReview),
  })
})

proRoutes.use(proProfileRoutes)
