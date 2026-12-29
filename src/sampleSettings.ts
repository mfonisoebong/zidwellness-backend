/** Made-up values for development, so the app can be seen without placeholders. Never used in production. */
import type { FrequencyId, PlanId } from './contract.ts'
import { getSettings, saveSettings, type Settings } from './settings.ts'
import { db } from './db.ts'

const prices = (daily: number, weekly: number, monthly: number): Record<FrequencyId, number> => ({
  daily,
  weekly,
  monthly,
  quarterly: monthly * 3,
  yearly: monthly * 12,
})

const benefits: Record<PlanId, string[]> = {
  basic: ['Doctor consultations', 'Basic medicines'],
  standard: ['Everything in Basic', 'Yearly health check', 'Common lab tests'],
  premium: ['Everything in Standard', 'Specialist consultations', 'Hospital admission'],
  gold: ['Everything in Premium', 'Surgery', 'Dental and eye care'],
}

const sample: Settings = {
  planAmounts: { basic: prices(200, 1250, 5000), standard: prices(400, 2500, 10_000), premium: prices(800, 5000, 20_000), gold: prices(1400, 8750, 35_000) },
  benefits,
  levelRequirements: {
    standard: 'Make 3 on-time contributions to reach Level 02.',
    premium: 'Make 3 more on-time contributions to reach Level 03.',
    gold: 'Make 6 more on-time contributions to reach Level 04.',
  },
  hmoPartner: 'Sample HMO Partner',
  bankDebitFee: 50,
  commissionPercent: 10,
  payoutWeekday: 5,
  verificationWorkingDays: 3,
  company: { name: 'Zidwellness (sample details)', registrationNumber: 'RC 0000000', address: '1 Example Street, Akure, Ondo State' },
  support: { phone: '0800 000 0000', email: 'support@example.com', hours: 'Monday to Friday, 9:00 am to 5:00 pm' },
  payoutSetupUrl: null,
  sample: true,
}

/** Leaves settings that somebody has already saved alone. */
export async function addSampleSettings() {
  if ((await db.settings.countDocuments()) > 0) return { added: false, settings: await getSettings() }
  return { added: true, settings: await saveSettings(sample) }
}
