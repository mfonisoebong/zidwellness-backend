/** Creates the demo accounts from the design. Running it again resets only those accounts. */
import { ObjectId } from 'mongodb'
import { hashPassword } from './auth.ts'
import { config } from './config.ts'
import type { DocumentType } from './contract.ts'
import { client, createIndexes, db, documentFiles, type BookingDoc, type ProDocument, type Professional, type User } from './db.ts'
import { addSampleSettings } from './sampleSettings.ts'
import { planAmount, type Settings } from './settings.ts'
import { newProfessional } from './professionals.ts'
import { addMonths, DAY, MINUTE, nextWeekday, startOfDay } from './time.ts'

if (config.production) throw new Error('The demo accounts must not be created in production.')

const PASSWORD = 'Demo1234'
const EMAILS = { member: 'adaeze.okafor@example.com', pro: 'ngozi.eze@example.com', newPro: 'ngozi.setup@example.com' }
const now = new Date()
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY)
const todayAt = (hours: number, minutes: number) => new Date(startOfDay(now).getTime() + (hours * 60 + minutes) * MINUTE)

async function removeDemoData() {
  const users = await db.users.find({ email: { $in: Object.values(EMAILS) } }).toArray()
  const ids = users.map((user) => user._id)
  const owned = { userId: { $in: ids } }
  const professional = { professionalId: { $in: ids } }
  const groups = (await db.groups.find({ ownerId: { $in: ids } }).toArray()).map((group) => group._id)
  const bookings = (await db.bookings.find(professional).toArray()).map((booking) => booking._id)
  const files = await documentFiles.find({ 'metadata.professionalId': { $in: ids } }).toArray()
  await Promise.all([
    ...files.map((file) => documentFiles.delete(file._id)),
    db.sessions.deleteMany(owned),
    db.onboarding.deleteMany({ _id: { $in: ids } }),
    db.plans.deleteMany(owned),
    db.beneficiaries.deleteMany(owned),
    db.contributions.deleteMany(owned),
    db.notifications.deleteMany(owned),
    db.claims.deleteMany(owned),
    db.passwordResets.deleteMany(owned),
    db.supportRequests.deleteMany(owned),
    db.groupMembers.deleteMany({ $or: [owned, { groupId: { $in: groups } }] }),
    db.groups.deleteMany({ _id: { $in: groups } }),
    db.messages.deleteMany({ bookingId: { $in: bookings } }),
    db.professionals.deleteMany({ _id: { $in: ids } }),
    db.bookings.deleteMany(professional),
    db.payouts.deleteMany(professional),
    db.reviews.deleteMany(professional),
  ])
  await db.users.deleteMany({ _id: { $in: ids } })
}

async function createUser(fullName: string, email: string) {
  const user: User = {
    _id: new ObjectId(),
    fullName,
    email,
    phone: '08031234567',
    passwordHash: await hashPassword(PASSWORD),
    termsAcceptedAt: now,
    createdAt: now,
  }
  await db.users.insertOne(user)
  return user._id
}

async function seedMember(settings: Settings) {
  const userId = await createUser('Adaeze Okafor', EMAILS.member)
  const planId = new ObjectId()
  const nextContributionAt = new Date(startOfDay(now).getTime() + 5 * DAY + 9 * 60 * MINUTE)
  const amount = planAmount(settings, 'standard', 'monthly')
  await db.plans.insertOne({
    _id: planId,
    userId,
    plan: 'standard',
    recipient: 'myself',
    frequency: 'monthly',
    payment: 'card',
    amount,
    consentedAt: daysAgo(90),
    paymentConfirmedAt: daysAgo(89),
    enrolmentConfirmedAt: daysAgo(88),
    nextContributionAt,
    renewsAt: null,
    levelProgress: 60,
    createdAt: daysAgo(90),
  })
  await db.beneficiaries.insertMany(
    [
      { name: 'Mum', initials: 'FA', relationship: 'parent' as const, status: 'pending' as const },
      { name: 'Tobi', initials: 'TA', relationship: 'child' as const, status: 'active' as const },
      { name: 'Chidi', initials: 'CO', relationship: 'sibling' as const, status: 'active' as const },
    ].map((person, i) => ({ _id: new ObjectId(), userId, ...person, createdAt: new Date(now.getTime() + i) })),
  )
  await db.contributions.insertMany(
    (['successful', 'failed', 'successful'] as const).map((status, i) => ({
      _id: new ObjectId(),
      planId,
      userId,
      amount,
      method: 'card' as const,
      status,
      date: addMonths(nextContributionAt, -(i + 1)),
    })),
  )
  await db.notifications.insertMany(
    [
      { message: 'Your contribution is due in 5 days.', link: '/plan/payment' },
      { message: "We're checking Mum's details.", link: '/people' },
    ].map((note) => ({
      _id: new ObjectId(),
      userId,
      ...note,
      readAt: null,
      createdAt: now,
    })),
  )
}

const document = (fileName: string, status: ProDocument['status']): ProDocument => ({
  // Demo documents have no stored file behind them.
  fileId: new ObjectId(),
  fileName,
  status,
  uploadedAt: daysAgo(3),
})

const nurse = (userId: ObjectId): Professional => ({
  ...newProfessional(userId),
  category: 'nurse',
  title: 'RN',
  city: 'Akure',
  travelCharges: { upTo5: 0, upTo15: 2000, upTo30: 4500 },
  services: [
    { name: 'Home nursing visit', durationMinutes: 60, details: 'at the patient’s home', price: 15000 },
    { name: 'Wound dressing', durationMinutes: 30, details: 'home or clinic', price: 8000 },
    { name: 'Injection administration', durationMinutes: 20, details: 'prescription required', price: 5000 },
  ].map((service) => ({ _id: new ObjectId(), ...service, offered: true })),
})

async function seedNewProfessional() {
  const userId = await createUser('Ngozi Eze', EMAILS.newPro)
  await db.professionals.insertOne({
    ...nurse(userId),
    documents: {
      governmentId: document('id-card.jpg', 'verified'),
      licence: document('licence-2026.pdf', 'in_review'),
      qualification: document('bnsc-certificate.pdf', 'in_review'),
    },
  })
}

async function seedLiveProfessional(settings: Settings) {
  const userId = await createUser('Ngozi Eze', EMAILS.pro)
  const documents: Record<DocumentType, ProDocument> = {
    governmentId: document('id-card.jpg', 'verified'),
    licence: document('licence-2026.pdf', 'verified'),
    qualification: document('bnsc-certificate.pdf', 'verified'),
    addressProof: document('utility-bill.pdf', 'verified'),
  }
  await db.professionals.insertOne({
    ...nurse(userId),
    documents,
    servicesSavedAt: now,
    availabilitySavedAt: now,
    online: true,
    headline: 'Home nursing',
    bio: 'Registered nurse offering home visits, wound care and injections around Akure.',
    languages: ['English', 'Yoruba', 'Igbo'],
    payoutAccount: { bank: 'GTBank', last4: '4821' },
    stats: { rating: 4.9, reviews: 54, bookings: 86, favourites: 31, repeatCustomers: 12 },
    sample: true,
  })

  const scheduled = new ObjectId()
  const paid = new ObjectId()
  await db.payouts.insertMany([
    {
      _id: scheduled,
      professionalId: userId,
      date: settings.payoutWeekday === null ? null : nextWeekday(now, settings.payoutWeekday),
      status: 'scheduled',
      reference: null,
      paidAt: null,
    },
    { _id: paid, professionalId: userId, date: daysAgo(6), status: 'paid', reference: 'PO-DEMO', paidAt: daysAgo(6) },
  ])

  const visit = { service: 'Home nursing visit', durationMinutes: 60, price: 15000 }
  const dressing = { service: 'Wound dressing', durationMinutes: 30, price: 8000 }
  const injection = { service: 'Injection administration', durationMinutes: 20, price: 5000 }
  const tunde = { customerName: 'Tunde B.', area: 'Alagbaka', address: '4 Alagbaka Road, Alagbaka', distanceKm: 4.2, travelMinutes: 15 }
  const folake = { customerName: 'Mrs Folake A.', area: 'Oba-Ile', address: '12 Adebayo Close, Oba-Ile', distanceKm: 3.1, travelMinutes: 10 }
  const chidi = { customerName: 'Chidi O.', area: 'Ijapo', address: '7 Ijapo Estate, Ijapo', distanceKm: 5.4, travelMinutes: 18 }

  const base = {
    professionalId: userId,
    customerNote: '',
    commissionPercent: settings.commissionPercent,
    respondBy: now,
    careNotes: '',
    nextSteps: [],
    completedAt: null,
    payoutId: null,
  }
  const completed = (days: number, payoutId: ObjectId) => ({
    ...base,
    status: 'completed' as const,
    scheduledFor: daysAgo(days),
    completedAt: daysAgo(days),
    payoutId,
  })
  const bookings: Omit<BookingDoc, '_id' | 'reference'>[] = [
    { ...base, ...visit, ...tunde, status: 'requested', scheduledFor: todayAt(14, 0), respondBy: new Date(now.getTime() + 14 * MINUTE) },
    {
      ...base,
      ...dressing,
      ...folake,
      status: 'confirmed',
      scheduledFor: todayAt(10, 30),
      customerNote: 'Dressing change on the left leg, 5 days after surgery. Gate code 2290.',
    },
    { ...base, ...injection, ...chidi, status: 'confirmed', scheduledFor: todayAt(16, 30) },
    { ...completed(1, scheduled), ...dressing, ...folake },
    { ...completed(8, paid), ...visit, ...tunde },
    { ...completed(9, paid), ...injection, ...chidi },
  ]
  await db.bookings.insertMany(bookings.map((booking, i) => ({ _id: new ObjectId(), ...booking, reference: `FC-DEMO${i + 1}` })))

  await db.reviews.insertMany([
    {
      _id: new ObjectId(),
      professionalId: userId,
      author: 'Tunde B.',
      stars: 5,
      text: 'Arrived on time and explained everything to my dad. Booked her again for next week.',
      service: 'Home nursing visit',
      date: daysAgo(8),
    },
    {
      _id: new ObjectId(),
      professionalId: userId,
      author: 'Chidi O.',
      stars: 4,
      text: 'Very gentle and professional. Running a little late but kept me updated.',
      service: 'Injection administration',
      date: daysAgo(9),
    },
  ])
}

try {
  await createIndexes()
  await removeDemoData()
  const { settings } = await addSampleSettings()
  await seedMember(settings)
  await seedNewProfessional()
  await seedLiveProfessional(settings)
  console.log(`Demo accounts ready. Password for all three: ${PASSWORD}`)
  console.log(`  ${EMAILS.member}  member with an active plan`)
  console.log(`  ${EMAILS.newPro}  professional part-way through setup`)
  console.log(`  ${EMAILS.pro}  professional who is live and taking bookings`)
} finally {
  await client.close()
}
