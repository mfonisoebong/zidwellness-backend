import { z } from 'zod'

/** Treats an empty variable the same as a missing one. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === '' ? undefined : value), schema.optional())

const Env = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().default(4000),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().default('zidwellness'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  APP_URL: z.url().default('http://localhost:5173'),
  SMTP_URL: optional(z.string().regex(/^smtps?:\/\//, 'must start with smtp:// or smtps://')),
  MAIL_FROM: z.string().default('Zidwellness <no-reply@localhost>'),
  INTERNAL_API_KEY: optional(z.string().min(16)),
})

const parsed = Env.safeParse(process.env)
if (!parsed.success) {
  console.error(`Invalid environment. Copy .env.example to .env and check these values:\n${z.prettifyError(parsed.error)}`)
  process.exit(1)
}
const env = parsed.data

export const config = {
  production: env.NODE_ENV === 'production',
  port: env.PORT,
  mongoUri: env.MONGODB_URI,
  dbName: env.MONGODB_DB,
  trustProxy: env.TRUST_PROXY,
  appUrl: env.APP_URL.replace(/\/$/, ''),
  smtpUrl: env.SMTP_URL ?? null,
  mailFrom: env.MAIL_FROM,
  internalApiKey: env.INTERNAL_API_KEY ?? null,
}
