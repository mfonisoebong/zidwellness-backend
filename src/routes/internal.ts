/**
 * Events that will come from systems that do not exist yet: the payment provider, the HMO partner,
 * the document checking team and the Find Care customer app. Protected by INTERNAL_API_KEY.
 */
import { Router } from 'express'
import { ObjectId } from 'mongodb'
import { z } from 'zod'
import { requireInternalKey } from '../auth.ts'
import { DocumentType, MessageInput } from '../contract.ts'
import { db, nextNumber, type Plan } from '../db.ts'
import { HttpError, idParam, parseBody } from '../http.ts'
import { notify } from '../notify.ts'
import { isActive } from '../plans.ts'
import { isDayOff } from '../professionals.ts'
import { getSettings, planAmount, saveSettings } from '../settings.ts'
import { SettingsInput } from '../settingsInput.ts'
import { addMonths, MINUTE, nextContribution } from '../time.ts'

/** A plan becomes active only when both the payment and the HMO enrolment are confirmed. */
async function activateIfConfirmed(plan: Plan) {
  if (!isActive(plan) || plan.renewsAt !== null) return
  const { modifiedCount } = await db.plans.updateOne({ _id: plan._id, renewsAt: null }, { $set: { renewsAt: addMonths(new Date(), 12) } })
  if (modifiedCount === 0) return
  await Promise.all([
    db.beneficiaries.updateMany({ userId: plan.userId }, { $set: { status: 'active' } }),
    notify(plan.userId, 'Your health plan is active.', '/plan'),
  ])
}

export const internalRoutes = Router()
internalRoutes.use(requireInternalKey)

internalRoutes.get('/settings', async (_req, res) => {
  res.json(await getSettings())
})

internalRoutes.patch('/settings', async (req, res) => {
  res.json(await saveSettings(parseBody(SettingsInput, req)))
})

internalRoutes.post('/plans/:id/payment', async (req, res) => {
  const { status } = parseBody(z.object({ status: z.enum(['successful', 'failed']) }), req)
  const plan = await db.plans.findOne({ _id: idParam(req) })
  if (!plan) throw new HttpError(404, 'Plan not found.')
  const now = new Date()
  const updated = await db.contributions.findOneAndUpdate({ planId: plan._id, status: 'processing' }, { $set: { status } }, { sort: { date: 1 } })
  if (!updated) {
    await db.contributions.insertOne({
      _id: new ObjectId(),
      planId: plan._id,
      userId: plan.userId,
      amount: plan.amount,
      method: plan.payment,
      status,
      date: now,
    })
  }
  if (status === 'successful') {
    const paid = await db.plans.findOneAndUpdate(
      { _id: plan._id },
      { $set: { paymentConfirmedAt: plan.paymentConfirmedAt ?? now, nextContributionAt: nextContribution(plan.nextContributionAt ?? now, plan.frequency) } },
      { returnDocument: 'after' },
    )
    await activateIfConfirmed(paid!)
  } else {
    await notify(plan.userId, 'A contribution did not go through.', '/contributions')
  }
  res.status(204).end()
})

internalRoutes.post('/plans/:id/enrolment', async (req, res) => {
  const plan = await db.plans.findOneAndUpdate({ _id: idParam(req) }, { $set: { enrolmentConfirmedAt: new Date() } }, { returnDocument: 'after' })
  if (!plan) throw new HttpError(404, 'Plan not found.')
  await activateIfConfirmed(plan)
  res.status(204).end()
})

internalRoutes.put('/professionals/:id/documents/:type', async (req, res) => {
  const type = DocumentType.safeParse(req.params.type)
  const { status } = parseBody(z.object({ status: z.enum(['verified', 'rejected']) }), req)
  if (!type.success) throw new HttpError(404, 'Document not found.')
  const path = `documents.${type.data}`
  const { matchedCount } = await db.professionals.updateOne(
    { _id: idParam(req), [path]: { $exists: true } },
    { $set: { [`${path}.status`]: status, ...(status === 'rejected' && { online: false }) } },
  )
  if (matchedCount === 0) throw new HttpError(404, 'Document not found.')
  res.status(204).end()
})

const BookingRequestInput = z.object({
  professionalId: z.string().regex(/^[0-9a-f]{24}$/),
  serviceId: z.string().regex(/^[0-9a-f]{24}$/),
  customerName: z.string().trim().min(2).max(100),
  area: z.string().trim().min(2).max(100),
  address: z.string().trim().min(2).max(200),
  distanceKm: z.number().min(0).max(30),
  travelMinutes: z.number().int().min(0),
  customerNote: z.string().trim().max(1000).default(''),
  scheduledFor: z.iso.datetime(),
  respondWithinMinutes: z.number().int().min(1).max(1440).default(15),
})

internalRoutes.post('/bookings', async (req, res) => {
  const input = parseBody(BookingRequestInput, req)
  const professional = await db.professionals.findOne({ _id: new ObjectId(input.professionalId) })
  const service = professional?.services.find((item) => item._id.equals(input.serviceId) && item.offered)
  if (!professional || !service) throw new HttpError(404, 'This professional does not offer that service.')
  if (isDayOff(professional, new Date(input.scheduledFor))) throw new HttpError(409, 'This professional has time off that day.')
  if (!professional.online) throw new HttpError(409, 'This professional is offline.')
  const id = new ObjectId()
  const reference = `FC-${await nextNumber('booking', 20418)}`
  await db.bookings.insertOne({
    _id: id,
    professionalId: professional._id,
    reference,
    customerName: input.customerName,
    service: service.name,
    area: input.area,
    address: input.address,
    distanceKm: input.distanceKm,
    travelMinutes: input.travelMinutes,
    customerNote: input.customerNote,
    scheduledFor: new Date(input.scheduledFor),
    durationMinutes: service.durationMinutes,
    price: service.price,
    commissionPercent: (await getSettings()).commissionPercent,
    status: 'requested',
    respondBy: new Date(Date.now() + input.respondWithinMinutes * MINUTE),
    careNotes: '',
    nextSteps: [],
    completedAt: null,
    payoutId: null,
  })
  res.status(201).json({ id: id.toHexString(), reference })
})

internalRoutes.post('/payouts/:id/paid', async (req, res) => {
  const reference = `PO-${await nextNumber('payout', 1182)}`
  const now = new Date()
  const payout = await db.payouts.findOneAndUpdate({ _id: idParam(req), status: 'scheduled' }, [
    { $set: { status: 'paid', reference, paidAt: now, date: { $ifNull: ['$date', now] } } },
  ])
  if (!payout) throw new HttpError(409, 'This payout does not exist or is already paid.')
  res.json({ reference })
})

/** The HMO partner's answer to a change of plan. */
internalRoutes.post('/plans/:id/change', async (req, res) => {
  const { status } = parseBody(z.object({ status: z.enum(['approved', 'declined']) }), req)
  const plan = await db.plans.findOne({ _id: idParam(req) })
  const requested = plan?.requestedPlan
  if (!plan || !requested) throw new HttpError(409, 'No change of plan is waiting.')
  const approved = status === 'approved'
  await db.plans.updateOne(
    { _id: plan._id, requestedPlan: requested },
    { $set: { requestedPlan: null, ...(approved && { plan: requested, levelProgress: 0, amount: planAmount(await getSettings(), requested, plan.frequency) }) } },
  )
  await notify(plan.userId, approved ? 'Your change of plan is confirmed.' : 'Your change of plan was not approved.', '/plan')
  res.status(204).end()
})

internalRoutes.post('/beneficiaries/:id/enrolment', async (req, res) => {
  const person = await db.beneficiaries.findOneAndUpdate({ _id: idParam(req), status: 'pending' }, { $set: { status: 'active' } })
  if (!person) throw new HttpError(409, 'This person does not exist or is already covered.')
  await notify(person.userId, `${person.name} is now covered.`, '/card')
  res.status(204).end()
})

internalRoutes.post('/claims/:id/decision', async (req, res) => {
  const { status } = parseBody(z.object({ status: z.enum(['approved', 'declined']) }), req)
  const claim = await db.claims.findOneAndUpdate({ _id: idParam(req), status: 'submitted' }, { $set: { status } })
  if (!claim) throw new HttpError(409, 'This claim does not exist or is already decided.')
  await notify(claim.userId, `Claim ${claim.reference} was ${status}.`, '/claims')
  res.status(204).end()
})

internalRoutes.get('/support', async (_req, res) => {
  const requests = await db.supportRequests.find({ status: 'open' }).sort({ createdAt: 1 }).limit(200).toArray()
  res.json({ requests: requests.map(({ _id, userId: _, ...request }) => ({ id: _id.toHexString(), ...request })) })
})

internalRoutes.post('/support/:id/reply', async (req, res) => {
  const { reply } = parseBody(z.object({ reply: z.string().trim().min(1).max(5000) }), req)
  const request = await db.supportRequests.findOneAndUpdate({ _id: idParam(req) }, { $set: { reply, status: 'answered' } })
  if (!request) throw new HttpError(404, 'Request not found.')
  if (request.userId) await notify(request.userId, `We replied to your request ${request.number}.`, '/support')
  res.status(204).end()
})

internalRoutes.post('/bookings/:id/messages', async (req, res) => {
  const { text } = parseBody(MessageInput, req)
  const booking = await db.bookings.findOne({ _id: idParam(req), status: { $in: ['confirmed', 'on_the_way', 'in_care'] } })
  if (!booking) throw new HttpError(409, 'This booking is not open for messages.')
  await db.messages.insertOne({ _id: new ObjectId(), bookingId: booking._id, from: 'customer', text, sentAt: new Date() })
  res.status(204).end()
})

internalRoutes.post('/bookings/:id/review', async (req, res) => {
  const { stars, text } = parseBody(z.object({ stars: z.number().int().min(1).max(5), text: z.string().trim().min(2).max(1000) }), req)
  const booking = await db.bookings.findOne({ _id: idParam(req), status: 'completed' })
  if (!booking) throw new HttpError(409, 'Only completed bookings can be reviewed.')
  const { professionalId, customerName, service } = booking
  const { upsertedCount } = await db.reviews.updateOne(
    { bookingId: booking._id },
    { $setOnInsert: { professionalId, author: customerName, stars, text, service, date: new Date() } },
    { upsert: true },
  )
  if (upsertedCount === 0) throw new HttpError(409, 'This booking already has a review.')
  const total = { $multiply: [{ $ifNull: ['$stats.rating', 0] }, '$stats.reviews'] }
  await db.professionals.updateOne({ _id: professionalId }, [
    { $set: { 'stats.rating': { $divide: [{ $add: [total, stars] }, { $add: ['$stats.reviews', 1] }] }, 'stats.reviews': { $add: ['$stats.reviews', 1] } } },
  ])
  res.status(204).end()
})

/** Sent by the payment provider after its own secure form is completed. */
internalRoutes.put('/professionals/:id/payout-account', async (req, res) => {
  const payoutAccount = parseBody(z.object({ bank: z.string().trim().min(2).max(60), last4: z.string().regex(/^\d{4}$/) }), req)
  const { matchedCount } = await db.professionals.updateOne({ _id: idParam(req) }, { $set: { payoutAccount } })
  if (matchedCount === 0) throw new HttpError(404, 'Professional not found.')
  res.status(204).end()
})
