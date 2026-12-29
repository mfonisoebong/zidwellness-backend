/** Beneficiaries, their health cards and claims. */
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { ObjectId } from 'mongodb'
import { currentUser } from '../auth.ts'
import { Beneficiaries, Beneficiary, BeneficiaryInput, ClaimInput, Claims, HealthCards } from '../contract.ts'
import { db, nextNumber, type Beneficiary as BeneficiaryDoc } from '../db.ts'
import { HttpError, idParam, parseBody, send } from '../http.ts'
import { initials } from '../names.ts'
import { describePlan, isActive } from '../plans.ts'

export const peopleRoutes = Router()

const describePerson = (person: BeneficiaryDoc): Beneficiary => ({
  id: person._id.toHexString(),
  name: person.name,
  initials: person.initials,
  status: person.status,
  relationship: person.relationship ?? null,
  dateOfBirth: person.dateOfBirth ?? null,
  phone: person.phone || null,
  addedAt: person.createdAt.toISOString(),
})

const listPeople = (userId: ObjectId) => db.beneficiaries.find({ userId }).sort({ createdAt: 1 }).toArray()

peopleRoutes.get('/beneficiaries', async (_req, res) => {
  send(res, Beneficiaries, { beneficiaries: (await listPeople(currentUser(res)._id)).map(describePerson) })
})

peopleRoutes.post('/beneficiaries', async (req, res) => {
  const input = parseBody(BeneficiaryInput, req)
  const userId = currentUser(res)._id
  if (!(await db.plans.findOne({ userId }, { projection: { _id: 1 } }))) throw new HttpError(409, 'Create your health plan first, then add people to it.')
  if ((await db.beneficiaries.countDocuments({ userId })) >= 20) throw new HttpError(409, 'You can add up to 20 people.')
  const person: BeneficiaryDoc = {
    _id: new ObjectId(),
    userId,
    ...input,
    phone: input.phone.replace(/\D/g, ''),
    initials: initials(input.name),
    status: 'pending',
    createdAt: new Date(),
  }
  await db.beneficiaries.insertOne(person)
  send(res.status(201), Beneficiary, describePerson(person))
})

// Once the HMO partner has enrolled someone, changes have to go through them.
const LOCKED = 'This person is already covered. Contact support to change their details.'

peopleRoutes.put('/beneficiaries/:id', async (req, res) => {
  const input = parseBody(BeneficiaryInput, req)
  const person = await db.beneficiaries.findOneAndUpdate(
    { _id: idParam(req), userId: currentUser(res)._id, status: 'pending' },
    { $set: { ...input, phone: input.phone.replace(/\D/g, ''), initials: initials(input.name) } },
    { returnDocument: 'after' },
  )
  if (!person) throw new HttpError(409, LOCKED)
  send(res, Beneficiary, describePerson(person))
})

peopleRoutes.delete('/beneficiaries/:id', async (req, res) => {
  const { deletedCount } = await db.beneficiaries.deleteOne({ _id: idParam(req), userId: currentUser(res)._id, status: 'pending' })
  if (deletedCount === 0) throw new HttpError(409, LOCKED)
  res.status(204).end()
})

/** Gives a covered person their number and QR code the first time their card is opened. */
async function issueCard(person: BeneficiaryDoc) {
  if (person.cardToken) return person
  const issued = await db.beneficiaries.findOneAndUpdate(
    { _id: person._id, cardToken: { $exists: false } },
    { $set: { memberNumber: `ZW-${await nextNumber('member', 100000)}`, cardToken: randomBytes(18).toString('base64url') } },
    { returnDocument: 'after' },
  )
  return issued ?? (await db.beneficiaries.findOne({ _id: person._id }))!
}

peopleRoutes.get('/cards', async (_req, res) => {
  const userId = currentUser(res)._id
  const [plan, people] = await Promise.all([db.plans.findOne({ userId }), listPeople(userId)])
  const renewsAt = plan && describePlan(plan).renewsAt
  const covered = plan !== null && isActive(plan)
  const cards = await Promise.all(
    people.map(async (person) => {
      const active = covered && person.status === 'active'
      const card = active ? await issueCard(person) : null
      return {
        id: person._id.toHexString(),
        name: person.name,
        initials: person.initials,
        status: active ? ('active' as const) : ('pending' as const),
        memberNumber: card?.memberNumber ?? null,
        token: card?.cardToken ?? null,
        renewsAt,
      }
    }),
  )
  send(res, HealthCards, { plan: plan?.plan ?? null, cards })
})

async function listClaims(userId: ObjectId): Promise<Claims> {
  const claims = await db.claims.find({ userId }).sort({ submittedAt: -1 }).limit(100).toArray()
  return {
    claims: claims.map(({ _id, reference, beneficiaryName, provider, serviceDate, amount, description, status, submittedAt }) => ({
      id: _id.toHexString(),
      reference,
      beneficiaryName,
      provider,
      serviceDate,
      amount,
      description,
      status,
      submittedAt: submittedAt.toISOString(),
    })),
  }
}

peopleRoutes.get('/claims', async (_req, res) => send(res, Claims, await listClaims(currentUser(res)._id)))

peopleRoutes.post('/claims', async (req, res) => {
  const { beneficiaryId, ...input } = parseBody(ClaimInput, req)
  const userId = currentUser(res)._id
  const [plan, person] = await Promise.all([
    db.plans.findOne({ userId }),
    db.beneficiaries.findOne({ _id: new ObjectId(beneficiaryId), userId, status: 'active' }),
  ])
  if (!plan || !isActive(plan) || !person) throw new HttpError(409, 'Claims can be sent once this person is covered.')
  await db.claims.insertOne({
    _id: new ObjectId(),
    userId,
    beneficiaryId: person._id,
    beneficiaryName: person.name,
    reference: `CL-${await nextNumber('claim', 1000)}`,
    ...input,
    status: 'submitted',
    submittedAt: new Date(),
  })
  send(res.status(201), Claims, await listClaims(userId))
})
