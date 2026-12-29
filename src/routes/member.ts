import { Router, type Response } from 'express'
import { MongoServerError, ObjectId } from 'mongodb'
import { currentUser, requireUser } from '../auth.ts'
import {
  ActivatePlanInput,
  ChangeFrequencyInput,
  ChangePaymentInput,
  ChangePlanInput,
  Contributions,
  Dashboard,
  MemberPlan,
  Onboarding,
  OnboardingInput,
  RecurringInput,
  type Contribution,
} from '../contract.ts'
import { db, type Contribution as ContributionDoc, type OnboardingDoc, type Plan } from '../db.ts'
import { HttpError, parseBody, send } from '../http.ts'
import { firstName, initials } from '../names.ts'
import { describePlan } from '../plans.ts'
import { getSettings, planAmount, type Settings } from '../settings.ts'
import { accountRoutes } from './account.ts'
import { peopleRoutes } from './people.ts'

/** Fills in the design's preselected option for every step not answered yet. */
function describeOnboarding(saved: OnboardingDoc | null, settings: Settings): Onboarding {
  const plan = saved?.plan ?? 'standard'
  const frequency = saved?.frequency ?? 'monthly'
  return {
    recipient: saved?.recipient ?? 'parents',
    plan,
    frequency,
    payment: saved?.payment ?? 'card',
    nextStep: !saved?.recipient ? 'who' : !saved.plan ? 'plan' : !saved.frequency ? 'frequency' : 'payment',
    amount: planAmount(settings, plan, frequency),
  }
}

export const memberRoutes = Router()
memberRoutes.use(requireUser, accountRoutes, peopleRoutes)

const describeContribution = ({ _id, date, amount, method, status }: ContributionDoc): Contribution => ({
  id: _id.toHexString(),
  date: date.toISOString(),
  amount,
  method,
  status,
})

memberRoutes.get('/onboarding', async (_req, res) => {
  send(res, Onboarding, describeOnboarding(await db.onboarding.findOne({ _id: currentUser(res)._id }), await getSettings()))
})

memberRoutes.patch('/onboarding', async (req, res) => {
  const input = parseBody(OnboardingInput, req)
  const saved = await db.onboarding.findOneAndUpdate({ _id: currentUser(res)._id }, { $set: input }, { upsert: true, returnDocument: 'after' })
  send(res, Onboarding, describeOnboarding(saved, await getSettings()))
})

memberRoutes.post('/plans', async (req, res) => {
  const { payment } = parseBody(ActivatePlanInput, req)
  const user = currentUser(res)
  const saved = await db.onboarding.findOne({ _id: user._id })
  if (!saved?.recipient || !saved.plan || !saved.frequency) throw new HttpError(409, 'Finish the earlier steps before activating your plan.')

  const now = new Date()
  const plan: Plan = {
    _id: new ObjectId(),
    userId: user._id,
    plan: saved.plan,
    recipient: saved.recipient,
    frequency: saved.frequency,
    payment,
    amount: planAmount(await getSettings(), saved.plan, saved.frequency),
    consentedAt: now,
    paymentConfirmedAt: null,
    enrolmentConfirmedAt: null,
    nextContributionAt: null,
    renewsAt: null,
    levelProgress: 0,
    createdAt: now,
  }
  try {
    await db.plans.insertOne(plan)
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) throw new HttpError(409, 'You already have a health plan.')
    throw error
  }
  await Promise.all([
    db.onboarding.updateOne({ _id: user._id }, { $set: { payment } }),
    db.contributions.insertOne({
      _id: new ObjectId(),
      planId: plan._id,
      userId: user._id,
      amount: plan.amount,
      method: payment,
      status: 'processing',
      date: now,
    }),
    plan.recipient === 'myself' &&
      db.beneficiaries.insertOne({
        _id: new ObjectId(),
        userId: user._id,
        name: user.fullName,
        relationship: 'self',
        phone: user.phone,
        initials: initials(user.fullName),
        status: 'pending',
        createdAt: now,
      }),
  ])
  send(res.status(201), MemberPlan, describePlan(plan))
})

memberRoutes.get('/plans/current', async (_req, res) => {
  const plan = await db.plans.findOne({ userId: currentUser(res)._id })
  if (!plan) throw new HttpError(404, 'You do not have a health plan yet.')
  send(res, MemberPlan, describePlan(plan))
})

async function currentPlan(res: Response) {
  const plan = await db.plans.findOne({ userId: currentUser(res)._id })
  if (!plan) throw new HttpError(404, 'You do not have a health plan yet.')
  return plan
}

async function updatePlan(res: Response, set: Partial<Plan>) {
  const plan = await currentPlan(res)
  const updated = await db.plans.findOneAndUpdate({ _id: plan._id }, { $set: set }, { returnDocument: 'after' })
  send(res, MemberPlan, describePlan(updated!))
}

/** Takes effect from the next contribution. */
memberRoutes.put('/plans/current/frequency', async (req, res) => {
  const { frequency } = parseBody(ChangeFrequencyInput, req)
  await updatePlan(res, { frequency, amount: planAmount(await getSettings(), (await currentPlan(res)).plan, frequency) })
})

memberRoutes.put('/plans/current/payment', async (req, res) => {
  const { payment } = parseBody(ChangePaymentInput, req)
  await updatePlan(res, { payment, consentedAt: new Date(), recurring: payment !== 'manual' })
})

memberRoutes.put('/plans/current/recurring', async (req, res) => {
  const { recurring } = parseBody(RecurringInput, req)
  if (recurring && (await currentPlan(res)).payment === 'manual') throw new HttpError(409, 'Choose a card or bank account first.')
  await updatePlan(res, { recurring })
})

/** The plan itself changes only when the HMO partner confirms (see routes/internal.ts). */
memberRoutes.post('/plans/current/change', async (req, res) => {
  const { plan } = parseBody(ChangePlanInput, req)
  if ((await currentPlan(res)).plan === plan) throw new HttpError(409, 'You are already on this plan.')
  await updatePlan(res, { requestedPlan: plan })
})

memberRoutes.delete('/plans/current/change', async (_req, res) => updatePlan(res, { requestedPlan: null }))

const listContributions = async (res: Response): Promise<Contributions> => {
  const contributions = await db.contributions.find({ userId: currentUser(res)._id }).sort({ date: -1 }).limit(200).toArray()
  return { contributions: contributions.map(describeContribution) }
}

memberRoutes.get('/contributions', async (_req, res) => send(res, Contributions, await listContributions(res)))

/** Starts a contribution. It stays "processing" until the payment provider confirms it. */
memberRoutes.post('/contributions', async (_req, res) => {
  const plan = await currentPlan(res)
  const { upsertedCount } = await db.contributions.updateOne(
    { planId: plan._id, status: 'processing' },
    { $setOnInsert: { userId: plan.userId, amount: plan.amount, method: plan.payment, date: new Date() } },
    { upsert: true },
  )
  if (upsertedCount === 0) throw new HttpError(409, 'A contribution is already being processed.')
  send(res.status(201), Contributions, await listContributions(res))
})

memberRoutes.get('/dashboard', async (_req, res) => {
  const userId = currentUser(res)._id
  const [plan, beneficiaries, contributions, unreadNotifications] = await Promise.all([
    db.plans.findOne({ userId }),
    db.beneficiaries.find({ userId }).sort({ createdAt: 1 }).toArray(),
    db.contributions.find({ userId }).sort({ date: -1 }).limit(3).toArray(),
    db.notifications.countDocuments({ userId, readAt: null }),
  ])
  send(res, Dashboard, {
    plan: plan && describePlan(plan),
    beneficiaries: beneficiaries.map(({ _id, name, initials, status }) => ({ id: _id.toHexString(), name: firstName(name), initials, status })),
    contributions: contributions.map(describeContribution),
    unreadNotifications,
  })
})
