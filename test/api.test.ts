import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import type { z } from 'zod'

// Must be set before the app loads its configuration.
const KEY = 'test-internal-key-123456'
Object.assign(process.env, {
  MONGODB_DB: `zidwellness_test_${process.pid}`,
  INTERNAL_API_KEY: KEY,
})
const { app } = await import('../src/app.ts')
const { client, createIndexes, database, db } = await import('../src/db.ts')
const contract = await import('../src/contract.ts')
const time = await import('../src/time.ts')

let base = ''
const server = app.listen(0)
before(async () => {
  await createIndexes()
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const saved = await internal('PATCH', '/internal/settings', { commissionPercent: 10, payoutWeekday: 5, planAmounts: { gold: { weekly: 2500 } } })
  assert.equal(saved.status, 200)
})
after(async () => {
  await database.dropDatabase()
  await client.close()
  server.close()
  server.closeAllConnections()
})

/** A browser-like caller that keeps its session cookie. */
function caller(headers: Record<string, string> = {}) {
  let cookie = ''
  return async (method: string, path: string, body?: unknown) => {
    const isForm = body instanceof FormData
    const res = await fetch(base + path, {
      method,
      headers: { ...headers, cookie, ...(body !== undefined && !isForm && { 'content-type': 'application/json' }) },
      body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    })
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null }
  }
}
type Caller = ReturnType<typeof caller>
const internal = caller({ 'x-internal-key': KEY })

async function get<T extends z.ZodType>(call: Caller, path: string, schema: T): Promise<z.infer<T>> {
  const res = await call('GET', path)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return schema.parse(res.body)
}

let count = 0
const details = () => ({
  fullName: 'Ada Test',
  email: `ada${++count}@example.com`,
  phone: '0803 123 4567',
  password: 'secret123',
  confirmPassword: 'secret123',
  acceptTerms: true,
})
async function signUp() {
  const call = caller()
  const input = details()
  const res = await call('POST', '/auth/signup', input)
  assert.equal(res.status, 201)
  return { call, input, id: contract.Session.parse(res.body).user.id }
}

async function verifiedProfessional() {
  const pro = await signUp()
  assert.equal((await pro.call('PUT', '/pro/category', { category: 'nurse' })).status, 200)
  for (const type of contract.DocumentType.options) {
    const form = new FormData()
    form.append('file', new Blob(['%PDF-1.7 test']), 'çertificate.pdf')
    assert.equal((await pro.call('POST', `/pro/documents/${type}`, form)).status, 201)
    assert.equal((await internal('PUT', `/internal/professionals/${pro.id}/documents/${type}`, { status: 'verified' })).status, 204)
  }
  const added = await pro.call('POST', '/pro/services', { name: 'Wound dressing', durationMinutes: 30, details: 'home', price: 8000 })
  assert.equal(added.status, 201)
  assert.equal((await pro.call('PUT', '/pro/online', { online: true })).status, 204)
  const request = async (scheduledFor: Date) => {
    const res = await internal('POST', '/internal/bookings', {
      professionalId: pro.id,
      serviceId: added.body.services[0].id,
      customerName: 'Mrs Folake A.',
      area: 'Oba-Ile',
      address: '12 Adebayo Close',
      distanceKm: 3.1,
      travelMinutes: 10,
      scheduledFor: scheduledFor.toISOString(),
    })
    assert.equal(res.status, 201)
    return res.body.id as string
  }
  return { ...pro, request }
}

test('accounts: sign up, session, log out and log in', async () => {
  const bad = await caller()('POST', '/auth/signup', { ...details(), phone: '0803 12', password: 'short', confirmPassword: 'short', acceptTerms: false })
  assert.equal(bad.status, 400)
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['acceptTerms', 'password', 'phone'])

  const { call, input } = await signUp()
  assert.equal((await get(call, '/auth/me', contract.Session)).user.initials, 'AT')
  const duplicate = await caller()('POST', '/auth/signup', { ...input, email: input.email.toUpperCase() })
  assert.equal(duplicate.status, 409)
  assert.ok(duplicate.body.error.fields.email)

  assert.equal((await call('POST', '/auth/logout')).status, 204)
  assert.equal((await call('GET', '/auth/me')).status, 401)
  assert.equal((await caller()('POST', '/auth/login', { email: input.email, password: 'wrong' })).status, 401)
  assert.equal((await caller()('POST', '/auth/login', { email: { $ne: null }, password: { $ne: null } })).status, 400)
  const login = await caller()('POST', '/auth/login', { email: input.email, password: input.password })
  assert.equal(login.status, 200)
  assert.match(login.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax/)

  const user = await db.users.findOne({ email: input.email })
  assert.ok(!JSON.stringify(user).includes(input.password))
})

test('signed-out requests and malformed input are refused cleanly', async () => {
  for (const path of ['/dashboard', '/onboarding', '/plans/current', '/pro/home', '/pro/earnings']) {
    assert.equal((await caller()('GET', path)).status, 401, path)
  }
  assert.equal((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400)
  assert.equal((await caller()('POST', '/internal/bookings', {})).status, 401)
})

test('onboarding saves progress and a plan is active only after both confirmations', async () => {
  const { call } = await signUp()
  assert.equal((await get(call, '/onboarding', contract.Onboarding)).nextStep, 'who')
  assert.equal((await call('POST', '/plans', { payment: 'card', consent: true })).status, 409)

  await call('PATCH', '/onboarding', { recipient: 'myself' })
  await call('PATCH', '/onboarding', { plan: 'gold' })
  const progress = await call('PATCH', '/onboarding', { frequency: 'weekly' })
  assert.deepEqual([progress.body.nextStep, progress.body.amount], ['payment', 2500])
  assert.equal((await call('PATCH', '/onboarding', { plan: 'platinum' })).status, 400)
  assert.equal((await call('POST', '/plans', { payment: 'manual', consent: false })).status, 400)

  const created = await Promise.all([1, 2].map(() => call('POST', '/plans', { payment: 'manual', consent: true })))
  assert.deepEqual(created.map((res) => res.status).sort(), [201, 409], 'only one plan per person')

  let plan = await get(call, '/plans/current', contract.MemberPlan)
  assert.equal(plan.status, 'pending')
  await internal('POST', `/internal/plans/${plan.id}/payment`, { status: 'successful' })
  plan = await get(call, '/plans/current', contract.MemberPlan)
  assert.deepEqual([plan.status, plan.paymentConfirmed], ['pending', true])
  await internal('POST', `/internal/plans/${plan.id}/enrolment`)

  const dashboard = await get(call, '/dashboard', contract.Dashboard)
  assert.equal(dashboard.plan!.status, 'active')
  assert.ok(dashboard.plan!.nextContributionAt && dashboard.plan!.renewsAt)
  assert.deepEqual(dashboard.beneficiaries.map((person) => person.status), ['active'])
  assert.deepEqual(dashboard.contributions.map((item) => item.status), ['successful'])
  assert.equal(dashboard.unreadNotifications, 1)
})

test('professional setup: documents are checked and gate going online', async () => {
  const { call, id } = await signUp()
  assert.equal((await get(call, '/pro/setup', contract.ProSetup)).category, null)
  assert.equal((await call('GET', '/pro/home')).status, 409)
  await call('PUT', '/pro/category', { category: 'nurse' })

  const send = (content: string, type = 'licence') => {
    const form = new FormData()
    form.append('file', new Blob([content], { type: 'application/pdf' }), 'licence.pdf')
    return call('POST', `/pro/documents/${type}`, form)
  }
  assert.equal((await send('<script>not a pdf</script>')).status, 415)
  assert.equal((await send('%PDF-1', 'passport')).status, 404)
  assert.equal((await send('%PDF-1'.padEnd(10 * 1024 * 1024 + 1))).status, 413)
  for (const type of ['governmentId', 'licence', 'qualification']) assert.equal((await send('%PDF-1', type)).status, 201)
  assert.equal((await send('%PDF-1 again')).status, 201)
  assert.equal(await database.collection('documentFiles.files').countDocuments({ 'metadata.professionalId': (await db.users.findOne({ email: `ada${count}@example.com` }))!._id }), 3, 'replaced files are removed')

  const setup = await get(call, '/pro/setup', contract.ProSetup)
  assert.deepEqual([setup.filesUploaded, setup.verification, setup.done, setup.minutesLeft], [3, 'in_review', ['category', 'documents', 'verification'], 15])
  assert.equal((await call('PUT', '/pro/online', { online: true })).status, 403)
  await internal('PUT', `/internal/professionals/${id}/documents/licence`, { status: 'verified' })
  assert.equal((await send('%PDF-1')).status, 409)

  assert.equal((await call('POST', '/pro/services', { name: 'X', durationMinutes: 1, details: '', price: -5 })).status, 400)
  const { body } = await call('POST', '/pro/services', { name: 'Visit', durationMinutes: 60, details: 'home', price: 15000 })
  const serviceId = body.services[0].id
  assert.equal((await call('PUT', '/pro/services', { offered: { [serviceId]: false } })).status, 400)
  assert.equal((await call('PUT', '/pro/services', { offered: { [serviceId]: true } })).status, 200)
  const available = { mon: false, tue: true, wed: true, thu: true, fri: true, sat: true, sun: true }
  assert.equal((await call('PUT', '/pro/availability', { available: { mon: true } })).status, 400)
  assert.equal((await call('PUT', '/pro/availability', { available })).status, 200)
  assert.deepEqual((await get(call, '/pro/availability', contract.ProAvailability)).days.map((day) => day.available), Object.values(available))
})

test('bookings: accept, clash, advance once per stage, then earn', async () => {
  const { call, request } = await verifiedProfessional()
  const start = time.startOfDay(new Date()).getTime() + 12 * 60 * time.MINUTE
  const first = await request(new Date(start))

  assert.equal((await call('GET', `/pro/bookings/${first}`)).status, 404, 'address is hidden before accepting')
  const home = await get(call, '/pro/home', contract.ProHome)
  assert.deepEqual([home.request?.id, home.request?.net, home.schedule.length], [first, 7200, 0])

  const stranger = await verifiedProfessional()
  assert.equal((await stranger.call('POST', `/pro/bookings/${first}/accept`)).status, 409)
  assert.equal((await call('POST', `/pro/bookings/${first}/accept`)).status, 200)
  assert.equal((await stranger.call('GET', `/pro/bookings/${first}`)).status, 404)

  // 30 minutes of care plus a 30 minute break.
  const tooSoon = await request(new Date(start + 59 * time.MINUTE))
  assert.equal((await call('POST', `/pro/bookings/${tooSoon}/accept`)).status, 409)
  assert.equal((await call('POST', `/pro/bookings/${tooSoon}/decline`)).status, 204)
  const later = await request(new Date(start + 60 * time.MINUTE))
  assert.equal((await call('POST', `/pro/bookings/${later}/accept`)).status, 200)

  const expired = await request(new Date(start + 5 * 60 * time.MINUTE))
  await db.bookings.updateOne({ status: 'requested' }, { $set: { respondBy: new Date(0) } })
  assert.equal((await get(call, '/pro/home', contract.ProHome)).request, null)
  assert.equal((await call('POST', `/pro/bookings/${expired}/accept`)).status, 409)

  const advance = (from: string, extra = {}) => call('POST', `/pro/bookings/${first}/advance`, { from, ...extra })
  const taps = await Promise.all([advance('confirmed'), advance('confirmed')])
  assert.deepEqual(taps.map((res) => res.status).sort(), [200, 409], 'a double tap moves one stage')
  await advance('on_the_way')
  const done = contract.Booking.parse((await advance('in_care', { careNotes: 'Healing well.', nextSteps: ['followUp'] })).body)
  assert.deepEqual([done.stage, done.careNotes, done.nextSteps], ['completed', 'Healing well.', ['followUp']])
  assert.equal((await advance('completed')).status, 400)

  let earnings = await get(call, '/pro/earnings', contract.ProEarnings)
  assert.deepEqual([earnings.pending, earnings.paidThisMonth, earnings.nextPayout?.bookings, earnings.bookings[0].paid], [7200, 0, 1, false])
  assert.equal(time.weekday(new Date(earnings.nextPayout!.date!)), 5)
  assert.equal((await internal('POST', `/internal/payouts/${earnings.nextPayout!.id}/paid`)).status, 200)
  earnings = await get(call, '/pro/earnings', contract.ProEarnings)
  assert.deepEqual([earnings.pending, earnings.paidThisMonth, earnings.nextPayout, earnings.bookings[0].paid], [0, 7200, null, true])
  assert.equal((await get(call, '/pro/reviews', contract.ProReviews)).stats.bookings, 1)
})

test('dates follow Nigerian time', () => {
  assert.equal(time.startOfDay(new Date('2026-12-28T23:30:00Z')).toISOString(), '2026-12-28T23:00:00.000Z')
  assert.equal(time.startOfWeek(new Date('2026-12-28T10:00:00Z')).toISOString(), '2026-12-27T23:00:00.000Z')
  assert.equal(time.addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString(), '2026-02-28T10:00:00.000Z')
  // From a Friday, the next Friday is a week later.
  assert.equal(time.nextWeekday(new Date('2026-01-02T10:00:00Z'), 5).toISOString(), '2026-01-08T23:00:00.000Z')
})

async function activePlan() {
  const member = await signUp()
  await member.call('PATCH', '/onboarding', { recipient: 'myself', plan: 'gold', frequency: 'weekly' })
  const plan = await member.call('POST', '/plans', { payment: 'card', consent: true })
  assert.equal(plan.status, 201)
  assert.equal((await internal('POST', `/internal/plans/${plan.body.id}/payment`, { status: 'successful' })).status, 204)
  assert.equal((await internal('POST', `/internal/plans/${plan.body.id}/enrolment`)).status, 204)
  return { ...member, planId: plan.body.id as string }
}

test('account: profile, password change and reset', async (t) => {
  const { call, input } = await signUp()
  const updated = await call('PATCH', '/auth/me', { fullName: 'Ada New', phone: '0805 000 1111' })
  assert.equal(contract.Session.parse(updated.body).user.phone, '08050001111')

  const other = caller()
  await other('POST', '/auth/login', { email: input.email, password: 'secret123' })
  const change = { currentPassword: 'wrong', password: 'changed123', confirmPassword: 'changed123' }
  assert.ok((await call('PUT', '/auth/password', change)).body.error.fields.currentPassword)
  assert.equal((await call('PUT', '/auth/password', { ...change, currentPassword: 'secret123' })).status, 204)
  assert.equal((await call('GET', '/auth/me')).status, 200)
  assert.equal((await other('GET', '/auth/me')).status, 401)

  const log = t.mock.method(console, 'log', () => {})
  assert.equal((await caller()('POST', '/auth/forgot-password', { email: 'nobody@example.com' })).status, 204)
  assert.equal((await caller()('POST', '/auth/forgot-password', { email: input.email })).status, 204)
  while (log.mock.callCount() === 0) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(log.mock.callCount(), 1)
  const token = String(log.mock.calls[0].arguments[0]).match(/reset-password#(\S+)/)![1]
  const reset = { token, password: 'reset1234', confirmPassword: 'reset1234' }
  assert.equal((await caller()('POST', '/auth/reset-password', reset)).status, 204)
  assert.equal((await caller()('POST', '/auth/reset-password', reset)).status, 400)
  assert.equal((await call('GET', '/auth/me')).status, 401)
  assert.equal((await call('POST', '/auth/login', { email: input.email, password: 'reset1234' })).status, 200)
})

test('plan: contributions, payment method and change of plan', async () => {
  const { call, planId } = await activePlan()
  assert.equal((await call('POST', '/contributions')).status, 201)
  assert.equal((await call('POST', '/contributions')).status, 409)
  assert.equal((await get(call, '/contributions', contract.Contributions)).contributions.filter((c) => c.status === 'processing').length, 1)

  assert.equal((await call('PUT', '/plans/current/payment', { payment: 'manual', consent: false })).status, 400)
  assert.equal((await call('PUT', '/plans/current/payment', { payment: 'manual', consent: true })).body.recurring, false)
  assert.equal((await call('PUT', '/plans/current/recurring', { recurring: true })).status, 409)
  assert.equal((await call('PUT', '/plans/current/frequency', { frequency: 'daily' })).body.amount, null)

  assert.equal((await call('POST', '/plans/current/change', { plan: 'gold' })).status, 409)
  const requested = contract.MemberPlan.parse((await call('POST', '/plans/current/change', { plan: 'basic' })).body)
  assert.deepEqual([requested.plan, requested.requestedPlan], ['gold', 'basic'])
  assert.equal((await internal('POST', `/internal/plans/${planId}/change`, { status: 'approved' })).status, 204)
  const changed = await get(call, '/plans/current', contract.MemberPlan)
  assert.deepEqual([changed.plan, changed.requestedPlan], ['basic', null])
  const { notifications } = await get(call, '/notifications', contract.Notifications)
  assert.ok(notifications.length >= 2 && notifications.every((note) => !note.read))
  assert.ok((await call('POST', '/notifications/read')).body.notifications.every((note: { read: boolean }) => note.read))
})

test('people: cover, health cards and claims stay with their owner', async () => {
  const person = { name: 'Folake Ade', relationship: 'parent', dateOfBirth: '1960-02-01', phone: '' }
  assert.equal((await (await signUp()).call('POST', '/beneficiaries', person)).status, 409)

  const { call } = await activePlan()
  const stranger = await activePlan()
  const bad = await call('POST', '/beneficiaries', { ...person, dateOfBirth: '2999-01-01', phone: '12' })
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['dateOfBirth', 'phone'])
  const { id } = contract.Beneficiary.parse((await call('POST', '/beneficiaries', person)).body)
  assert.equal((await stranger.call('PUT', `/beneficiaries/${id}`, person)).status, 409)
  assert.equal((await stranger.call('DELETE', `/beneficiaries/${id}`)).status, 409)

  const claim = { beneficiaryId: id, provider: 'City Clinic', serviceDate: '2026-01-05', amount: 5000, description: 'Check-up' }
  assert.equal((await call('POST', '/claims', claim)).status, 409)
  const cardOf = async () => (await get(call, '/cards', contract.HealthCards)).cards.find((card) => card.id === id)!
  assert.equal((await cardOf()).token, null)

  assert.equal((await internal('POST', `/internal/beneficiaries/${id}/enrolment`)).status, 204)
  assert.equal((await call('DELETE', `/beneficiaries/${id}`)).status, 409)
  const card = await cardOf()
  assert.equal((await cardOf()).token, card.token)
  const check = await get(caller(), `/cards/${card.token}`, contract.CardCheck)
  assert.deepEqual([check.name, check.active, check.memberNumber], ['Folake Ade', true, card.memberNumber])
  assert.equal((await caller()('GET', '/cards/unknown')).status, 404)

  assert.equal((await stranger.call('POST', '/claims', claim)).status, 409)
  const sent = contract.Claims.parse((await call('POST', '/claims', claim)).body).claims[0]
  assert.equal(sent.status, 'submitted')
  assert.equal((await internal('POST', `/internal/claims/${sent.id}/decision`, { status: 'approved' })).status, 204)
  assert.equal((await get(call, '/claims', contract.Claims)).claims[0].status, 'approved')
})

test('groups and support', async () => {
  const owner = await signUp()
  const member = await signUp()
  const group = contract.Groups.parse((await owner.call('POST', '/groups', { name: 'Grace Church', type: 'church' })).body).owned!
  assert.equal((await owner.call('POST', '/groups', { name: 'Second', type: 'school' })).status, 409)
  assert.equal((await owner.call('POST', `/invites/${group.inviteCode}/join`)).status, 409)
  assert.equal((await get(caller(), `/invites/${group.inviteCode}`, contract.GroupInvite)).name, 'Grace Church')
  for (let i = 0; i < 2; i++) assert.equal((await member.call('POST', `/invites/${group.inviteCode}/join`)).body.joined.length, 1)
  assert.equal((await get(owner.call, '/groups', contract.Groups)).owned!.members.length, 1)
  await owner.call('POST', '/groups/invite-code')
  assert.equal((await caller()('GET', `/invites/${group.inviteCode}`)).status, 404)
  assert.equal((await member.call('POST', `/groups/${group.id}/leave`)).body.joined.length, 0)

  assert.equal((await caller()('POST', '/contact', { fullName: 'Ada', email: 'a@example.com', message: 'Hello, a question.' })).status, 204)
  assert.equal((await member.call('POST', '/support', { topic: 'payment', message: 'My payment is late.' })).status, 201)
  const open = (await internal('GET', '/internal/support')).body.requests as { id: string; message: string }[]
  const mine = open.find((request) => request.message === 'My payment is late.')!
  await internal('POST', `/internal/support/${mine.id}/reply`, { reply: 'We are checking.' })
  assert.equal((await get(member.call, '/support', contract.SupportRequests)).requests[0].reply, 'We are checking.')
})

test('professional: profile, travel, time off, messages and reviews', async () => {
  const { call, id: proId, request } = await verifiedProfessional()
  const profile = { title: 'RN', headline: 'Home nursing', bio: 'Registered nurse with home visits.', languages: ['English'], city: 'Akure' }
  assert.equal(contract.ProProfile.parse((await call('PUT', '/pro/profile', profile)).body).displayName, 'Ada Test, RN')
  const photo = (bytes: string | Uint8Array<ArrayBuffer>) => {
    const form = new FormData()
    form.append('file', new Blob([bytes]), 'me.png')
    return call('POST', '/pro/photo', form)
  }
  assert.equal((await photo('%PDF-1.7')).status, 415)
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
  assert.match((await photo(png)).body.photoPath, /^\/pro\/photo\?v=/)
  assert.equal((await call('PUT', '/pro/travel', { baseCity: 'Ondo', upTo5: 0, upTo15: 2000, upTo30: 4500 })).status, 204)
  assert.equal((await get(call, '/pro/services', contract.ProServices)).travelCharges.upTo15, 2000)

  const soon = new Date(Date.now() + 2 * time.DAY)
  const booking = await request(soon)
  assert.equal((await call('GET', `/pro/bookings/${booking}/messages`)).status, 404)
  const off = { start: time.localDate(soon), end: time.localDate(soon), reason: 'Leave' }
  const added = contract.ProTimeOff.parse((await call('POST', '/pro/time-off', off)).body).timeOff[0]
  assert.equal((await call('POST', `/pro/bookings/${booking}/accept`)).status, 409)
  assert.equal((await call('DELETE', `/pro/time-off/${added.id}`)).body.timeOff.length, 0)
  assert.equal((await call('POST', `/pro/bookings/${booking}/accept`)).status, 200)
  assert.equal((await call('POST', '/pro/time-off', off)).status, 409)
  assert.equal((await get(call, '/pro/bookings', contract.ProBookings)).bookings.length, 1)

  await internal('POST', `/internal/bookings/${booking}/messages`, { text: 'Please ring the bell.' })
  await call('POST', `/pro/bookings/${booking}/messages`, { text: 'Will do.' })
  const { messages } = await get(call, `/pro/bookings/${booking}/messages`, contract.BookingMessages)
  assert.deepEqual(messages.map((message) => message.from), ['customer', 'professional'])
  assert.equal((await (await verifiedProfessional()).call('GET', `/pro/bookings/${booking}/messages`)).status, 404)

  for (const from of ['confirmed', 'on_the_way', 'in_care']) await call('POST', `/pro/bookings/${booking}/advance`, { from })
  assert.equal((await call('POST', `/pro/bookings/${booking}/messages`, { text: 'Late' })).status, 409)
  assert.equal((await internal('POST', `/internal/bookings/${booking}/review`, { stars: 4, text: 'Kind and careful.' })).status, 204)
  assert.equal((await internal('POST', `/internal/bookings/${booking}/review`, { stars: 1, text: 'Again' })).status, 409)
  const [review] = (await get(call, '/pro/reviews/all', contract.ProAllReviews)).reviews
  assert.equal((await call('PUT', `/pro/reviews/${review.id}/reply`, { reply: 'Thank you!' })).body.reply, 'Thank you!')
  assert.equal((await get(call, '/pro/reviews', contract.ProReviews)).stats.rating, 4)
  await internal('PUT', `/internal/professionals/${proId}/payout-account`, { bank: 'GTBank', last4: '1234' })
  assert.equal((await get(call, '/pro/payout-account', contract.ProPayoutAccount)).account!.last4, '1234')
})

test('settings: public to read, protected to change, and fill in what was missing', async () => {
  assert.equal((await caller()('PATCH', '/internal/settings', { hmoPartner: 'X' })).status, 401)
  assert.equal((await internal('PATCH', '/internal/settings', { commissionPercent: 101 })).status, 400)
  assert.equal((await internal('PATCH', '/internal/settings', { unknown: 1 })).status, 400)

  const { call } = await activePlan()
  assert.equal((await call('PUT', '/plans/current/frequency', { frequency: 'yearly' })).body.amount, null)
  await call('POST', '/contributions')
  const planAmounts = { gold: { weekly: 3000, yearly: 120_000 } }
  await internal('PATCH', '/internal/settings', { planAmounts, hmoPartner: 'Test HMO', payoutSetupUrl: 'https://pay.example.com/setup' })
  const plan = await get(call, '/plans/current', contract.MemberPlan)
  assert.equal(plan.amount, 120_000)
  assert.ok(plan.renewsAt)
  const { contributions } = await get(call, '/contributions', contract.Contributions)
  // The first one was made at the old price and keeps it.
  assert.deepEqual(contributions.map((item) => item.amount), [120_000, 2500])

  const shown = await caller()('GET', '/settings')
  assert.equal(contract.BusinessSettings.parse(shown.body).hmoPartner, 'Test HMO')
  assert.equal(shown.body.commissionPercent, 10)
  assert.equal('payoutSetupUrl' in shown.body, false)
})
