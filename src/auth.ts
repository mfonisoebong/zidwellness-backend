import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import type { CookieOptions, NextFunction, Request, Response } from 'express'
import { ObjectId } from 'mongodb'
import { config } from './config.ts'
import { db, type User } from './db.ts'
import { HttpError } from './http.ts'
import { sendMail } from './mail.ts'
import { DAY, MINUTE } from './time.ts'

const COOKIE = 'zw_sid'
const SESSION_LENGTH = 30 * DAY
const cookieOptions: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' }

const SCRYPT: ScryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))))

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`
}

const unusedHash = await hashPassword(randomBytes(16).toString('hex'))

/** Does the same work when the user does not exist, so timing does not reveal who has an account. */
export async function verifyPassword(password: string, stored: string | undefined) {
  const [salt, key] = (stored ?? unusedHash).split(':').map((part) => Buffer.from(part, 'base64'))
  const matches = timingSafeEqual(await derive(password, salt), key)
  return matches && stored !== undefined
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export async function startSession(res: Response, userId: ObjectId) {
  const token = randomBytes(32).toString('base64url')
  await db.sessions.insertOne({ _id: hashToken(token), userId, expiresAt: new Date(Date.now() + SESSION_LENGTH) })
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_LENGTH })
}

export async function endSession(req: Request, res: Response) {
  const token = req.cookies[COOKIE]
  if (typeof token === 'string') await db.sessions.deleteOne({ _id: hashToken(token) })
  res.clearCookie(COOKIE, cookieOptions)
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies[COOKIE]
  const session = typeof token === 'string' ? await db.sessions.findOne({ _id: hashToken(token), expiresAt: { $gt: new Date() } }) : null
  const user = session && (await db.users.findOne({ _id: session.userId }))
  if (!user) throw new HttpError(401, 'Log in to continue.')
  res.locals.user = user
  next()
}

export const currentUser = (res: Response) => res.locals.user as User

export function requireInternalKey(req: Request, _res: Response, next: NextFunction) {
  if (!config.internalApiKey) throw new HttpError(404, 'Not found.')
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!timingSafeEqual(digest(req.get('x-internal-key') ?? ''), digest(config.internalApiKey))) throw new HttpError(401, 'Invalid key.')
  next()
}

const RESET_MINUTES = 60

export async function requestPasswordReset(email: string) {
  const user = await db.users.findOne({ email })
  if (!user) return
  const token = randomBytes(32).toString('base64url')
  await db.passwordResets.deleteMany({ userId: user._id })
  await db.passwordResets.insertOne({ _id: hashToken(token), userId: user._id, expiresAt: new Date(Date.now() + RESET_MINUTES * MINUTE) })
  await sendMail(
    user.email,
    'Reset your Zidwellness password',
    `Use this link to choose a new password. It works once, for ${RESET_MINUTES} minutes.\n\n${config.appUrl}/reset-password#${token}\n\nIf you did not ask for this, you can ignore this email.`,
  )
}

export async function finishPasswordReset(token: string, password: string) {
  const reset = await db.passwordResets.findOneAndDelete({ _id: hashToken(token), expiresAt: { $gt: new Date() } })
  if (!reset) throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.')
  await db.users.updateOne({ _id: reset.userId }, { $set: { passwordHash: await hashPassword(password) } })
  await db.sessions.deleteMany({ userId: reset.userId })
}
