import { rateLimit } from 'express-rate-limit'

const shared = {
  windowMs: 15 * 60_000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { message: 'Too many attempts. Wait a few minutes and try again.' } },
} as const

export const limitFailures = rateLimit({ ...shared, limit: 20, skipSuccessfulRequests: true })
/** For public requests that send something, where successful ones count too. */
export const limitSending = rateLimit({ ...shared, limit: 10 })
/** For public pages that look something up by a secret code. */
export const limitLookups = rateLimit({ ...shared, limit: 200 })
