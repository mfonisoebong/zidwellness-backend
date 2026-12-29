/** The professional's public profile, travel, time off, messages and reviews. Mounted inside routes/pro.ts. */
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Router, type Response } from 'express'
import { ObjectId } from 'mongodb'
import { currentUser } from '../auth.ts'
import {
  BookingMessages,
  BookingStage,
  MessageInput,
  ProAllReviews,
  ProBookings,
  ProPayoutAccount,
  ProProfile,
  ProProfileInput,
  ProTimeOff,
  ReplyInput,
  Review,
  TimeOffInput,
  TravelInput,
} from '../contract.ts'
import { db, documentFiles, type BookingDoc, type Professional } from '../db.ts'
import { HttpError, idParam, parseBody, send } from '../http.ts'
import { initials, withoutSurname } from '../names.ts'
import { describeReview, displayName, isApproved, photoPath, pro, proSettings, summariseBooking, updatePro } from '../professionals.ts'
import { localDate } from '../time.ts'
import { detectType, upload } from '../uploads.ts'

export const proProfileRoutes = Router()

function describeProfile(res: Response, professional: Professional): ProProfile {
  const { fullName } = currentUser(res)
  return {
    displayName: displayName(professional, fullName),
    initials: initials(fullName),
    category: professional.category,
    title: professional.title,
    headline: professional.headline,
    bio: professional.bio ?? null,
    languages: professional.languages ?? [],
    city: professional.city,
    verified: isApproved(professional),
    photoPath: photoPath(professional),
  }
}

proProfileRoutes.get('/profile', (_req, res) => send(res, ProProfile, describeProfile(res, pro(res))))

proProfileRoutes.put('/profile', async (req, res) => {
  const { title, ...input } = parseBody(ProProfileInput, req)
  send(res, ProProfile, describeProfile(res, await updatePro(res, { ...input, title: title || null })))
})

proProfileRoutes.get('/photo', async (_req, res) => {
  const { photo } = pro(res)
  if (!photo) throw new HttpError(404, 'No photo yet.')
  res.type(photo.contentType)
  await pipeline(documentFiles.openDownloadStream(photo.fileId), res)
})

proProfileRoutes.post('/photo', upload.single('file'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose a photo to upload.')
  const contentType = detectType(req.file.buffer)
  if (contentType !== 'image/jpeg' && contentType !== 'image/png') throw new HttpError(415, 'Upload a JPG or PNG photo.')
  const file = documentFiles.openUploadStream('photo', { metadata: { professionalId: pro(res)._id, type: 'photo', contentType } })
  await pipeline(Readable.from([req.file.buffer]), file)
  const previous = await db.professionals.findOneAndUpdate({ _id: pro(res)._id }, { $set: { photo: { fileId: file.id, contentType } } })
  if (previous?.photo) await documentFiles.delete(previous.photo.fileId).catch((error) => console.error('Could not delete an old photo', error))
  send(res.status(201), ProProfile, describeProfile(res, { ...pro(res), photo: { fileId: file.id, contentType } }))
})

proProfileRoutes.put('/travel', async (req, res) => {
  const { baseCity, ...travelCharges } = parseBody(TravelInput, req)
  await updatePro(res, { city: baseCity, travelCharges })
  res.status(204).end()
})

const describeTimeOff = ({ timeOff = [] }: Professional): ProTimeOff => ({
  timeOff: timeOff
    .filter(({ end }) => end >= localDate(new Date()))
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(({ _id, ...item }) => ({ id: _id.toHexString(), ...item })),
})

proProfileRoutes.get('/time-off', (_req, res) => send(res, ProTimeOff, describeTimeOff(pro(res))))

proProfileRoutes.post('/time-off', async (req, res) => {
  const input = parseBody(TimeOffInput, req)
  if (input.end < localDate(new Date())) throw new HttpError(400, 'Choose a day that has not passed.', { end: 'Choose a day that has not passed.' })
  if ((pro(res).timeOff ?? []).length >= 100) throw new HttpError(409, 'Remove some older time off first.')
  const booked = await db.bookings.find({ professionalId: pro(res)._id, status: { $in: ['confirmed', 'on_the_way', 'in_care'] } }).toArray()
  const clash = booked.find(({ scheduledFor }) => input.start <= localDate(scheduledFor) && localDate(scheduledFor) <= input.end)
  if (clash) throw new HttpError(409, `You have a booking in those dates (${clash.reference}).`)
  const updated = await db.professionals.findOneAndUpdate(
    { _id: pro(res)._id },
    { $push: { timeOff: { _id: new ObjectId(), ...input } } },
    { returnDocument: 'after' },
  )
  send(res.status(201), ProTimeOff, describeTimeOff(updated!))
})

proProfileRoutes.delete('/time-off/:id', async (req, res) => {
  const updated = await db.professionals.findOneAndUpdate(
    { _id: pro(res)._id },
    { $pull: { timeOff: { _id: idParam(req) } } },
    { returnDocument: 'after' },
  )
  send(res, ProTimeOff, describeTimeOff(updated!))
})

proProfileRoutes.get('/bookings', async (_req, res) => {
  const bookings = await db.bookings
    .find({ professionalId: pro(res)._id, status: { $in: BookingStage.options } })
    .sort({ scheduledFor: -1 })
    .limit(300)
    .toArray()
  send(res, ProBookings, {
    bookings: bookings.map((booking) => ({ ...summariseBooking(booking), reference: booking.reference, stage: BookingStage.parse(booking.status) })),
  })
})

async function describeMessages(booking: BookingDoc): Promise<BookingMessages> {
  const messages = await db.messages.find({ bookingId: booking._id }).sort({ sentAt: -1 }).limit(200).toArray()
  return {
    customerName: booking.customerName,
    customerFirstName: withoutSurname(booking.customerName),
    customerInitials: initials(booking.customerName),
    service: booking.service,
    reference: booking.reference,
    open: booking.status !== 'completed',
    messages: messages.reverse().map(({ _id, from, text, sentAt }) => ({ id: _id.toHexString(), from, text, sentAt: sentAt.toISOString() })),
  }
}

async function findBooking(res: Response, _id: ObjectId) {
  const booking = await db.bookings.findOne({ _id, professionalId: pro(res)._id, status: { $in: BookingStage.options } })
  if (!booking) throw new HttpError(404, 'We could not find that booking.')
  return booking
}

proProfileRoutes.get('/bookings/:id/messages', async (req, res) => {
  send(res, BookingMessages, await describeMessages(await findBooking(res, idParam(req))))
})

proProfileRoutes.post('/bookings/:id/messages', async (req, res) => {
  const { text } = parseBody(MessageInput, req)
  const booking = await findBooking(res, idParam(req))
  if (booking.status === 'completed') throw new HttpError(409, 'This booking is finished, so messages are closed.')
  await db.messages.insertOne({ _id: new ObjectId(), bookingId: booking._id, from: 'professional', text, sentAt: new Date() })
  send(res.status(201), BookingMessages, await describeMessages(booking))
})

proProfileRoutes.get('/reviews/all', async (_req, res) => {
  const reviews = await db.reviews.find({ professionalId: pro(res)._id }).sort({ date: -1 }).limit(200).toArray()
  send(res, ProAllReviews, { reviews: reviews.map(describeReview) })
})

proProfileRoutes.put('/reviews/:id/reply', async (req, res) => {
  const { reply } = parseBody(ReplyInput, req)
  const review = await db.reviews.findOneAndUpdate({ _id: idParam(req), professionalId: pro(res)._id }, { $set: { reply } }, { returnDocument: 'after' })
  if (!review) throw new HttpError(404, 'We could not find that review.')
  send(res, Review, describeReview(review))
})

proProfileRoutes.get('/payout-account', (_req, res) => send(res, ProPayoutAccount, { account: pro(res).payoutAccount, setupUrl: proSettings(res).payoutSetupUrl }))
