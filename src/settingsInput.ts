import { z } from 'zod'
import { BusinessSettings } from './contract.ts'

export const SettingsInput = BusinessSettings.extend({
  /** The payment provider's secure form for payout accounts. */
  payoutSetupUrl: z.url({ protocol: /^https$/ }).nullable(),
})
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Send at least one setting.')
