import type { z } from 'zod'
import { config } from './config.ts'
import { BusinessSettings, type FrequencyId, type PlanId } from './contract.ts'
import { db } from './db.ts'
import { nextWeekday } from './time.ts'
import { SettingsInput } from './settingsInput.ts'

export type Settings = BusinessSettings & { payoutSetupUrl: string | null }

const ID = 'business'
const empty: Settings = {
  planAmounts: {},
  benefits: {},
  levelRequirements: {},
  hmoPartner: null,
  bankDebitFee: null,
  commissionPercent: null,
  payoutWeekday: null,
  verificationWorkingDays: null,
  company: null,
  support: null,
  sample: false,
  payoutSetupUrl: null,
}

export async function getSettings(): Promise<Settings> {
  const saved = await db.settings.findOne({ _id: ID }, { projection: { _id: 0 } })
  if (!saved || (saved.sample && config.production)) return empty
  return { ...empty, ...saved }
}

export const planAmount = (settings: Settings, plan: PlanId, frequency: FrequencyId) => settings.planAmounts[plan]?.[frequency] ?? null

/** Replaces only the fields given. */
export async function saveSettings(input: z.infer<typeof SettingsInput>) {
  await db.settings.updateOne({ _id: ID }, { $set: input }, { upsert: true })
  const settings = await getSettings()
  await fillMissing(settings)
  return settings
}

/**
 * Gives records made before a value was set that first value.
 * Amounts and rates already agreed never change here.
 */
async function fillMissing(settings: Settings) {
  for await (const plan of db.plans.find({ $or: [{ amount: null }, { _id: { $in: await plansWithUnpricedContributions() } }] })) {
    const amount = plan.amount ?? planAmount(settings, plan.plan, plan.frequency)
    if (amount === null) continue
    await db.plans.updateOne({ _id: plan._id, amount: null }, { $set: { amount } })
    await db.contributions.updateMany({ planId: plan._id, amount: null }, { $set: { amount } })
  }
  const { commissionPercent, payoutWeekday } = settings
  if (commissionPercent !== null) await db.bookings.updateMany({ commissionPercent: null }, { $set: { commissionPercent } })
  if (payoutWeekday !== null) {
    await db.payouts.updateMany({ status: 'scheduled', date: null }, { $set: { date: nextWeekday(new Date(), payoutWeekday) } })
  }
}

const plansWithUnpricedContributions = () => db.contributions.distinct('planId', { amount: null })
