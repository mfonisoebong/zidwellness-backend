import { Router } from 'express'
import { MongoServerError, ObjectId } from 'mongodb'
import { currentUser, endSession, finishPasswordReset, hashPassword, requestPasswordReset, requireUser, startSession, verifyPassword } from '../auth.ts'
import { ChangePasswordInput, ForgotPasswordInput, LoginInput, ProfileInput, ResetPasswordInput, Session, SignupInput } from '../contract.ts'
import { db, type User } from '../db.ts'
import { HttpError, parseBody, send } from '../http.ts'
import { limitFailures, limitSending } from '../limits.ts'
import { firstName, initials } from '../names.ts'

async function describeSession(user: User): Promise<Session> {
  const [plan, professional] = await Promise.all([
    db.plans.findOne({ userId: user._id }, { projection: { _id: 1 } }),
    db.professionals.findOne({ _id: user._id }, { projection: { _id: 1 } }),
  ])
  return {
    user: {
      id: user._id.toHexString(),
      fullName: user.fullName,
      firstName: firstName(user.fullName),
      initials: initials(user.fullName),
      email: user.email,
      phone: user.phone,
    },
    hasPlan: plan !== null,
    isProfessional: professional !== null,
  }
}

export const authRoutes = Router()

authRoutes.post('/signup', limitFailures, async (req, res) => {
  const input = parseBody(SignupInput, req)
  const now = new Date()
  const user: User = {
    _id: new ObjectId(),
    fullName: input.fullName,
    email: input.email,
    phone: input.phone.replace(/\D/g, ''),
    passwordHash: await hashPassword(input.password),
    termsAcceptedAt: now,
    createdAt: now,
  }
  try {
    await db.users.insertOne(user)
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      const message = 'An account with this email already exists. Log in instead.'
      throw new HttpError(409, message, { email: message })
    }
    throw error
  }
  await startSession(res, user._id)
  send(res.status(201), Session, await describeSession(user))
})

authRoutes.post('/login', limitFailures, async (req, res) => {
  const input = parseBody(LoginInput, req)
  const user = await db.users.findOne({ email: input.email })
  const valid = await verifyPassword(input.password, user?.passwordHash)
  if (!user || !valid) throw new HttpError(401, 'That email and password do not match.')
  await startSession(res, user._id)
  send(res, Session, await describeSession(user))
})

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res)
  res.status(204).end()
})

authRoutes.get('/me', requireUser, async (_req, res) => {
  send(res, Session, await describeSession(currentUser(res)))
})

authRoutes.patch('/me', requireUser, async (req, res) => {
  const { fullName, phone } = parseBody(ProfileInput, req)
  const user = await db.users.findOneAndUpdate(
    { _id: currentUser(res)._id },
    { $set: { fullName, phone: phone.replace(/\D/g, '') } },
    { returnDocument: 'after' },
  )
  send(res, Session, await describeSession(user!))
})

authRoutes.put('/password', limitFailures, requireUser, async (req, res) => {
  const { currentPassword, password } = parseBody(ChangePasswordInput, req)
  const user = currentUser(res)
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'That is not your current password.', { currentPassword: 'That is not your current password.' })
  }
  await db.users.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } })
  // Every other device has to log in again.
  await db.sessions.deleteMany({ userId: user._id })
  await startSession(res, user._id)
  res.status(204).end()
})

authRoutes.post('/forgot-password', limitSending, async (req, res) => {
  const { email } = parseBody(ForgotPasswordInput, req)
  // Not awaited, and the answer is always the same, so nobody can find out who has an account.
  requestPasswordReset(email).catch((error) => console.error('Could not send a password reset', error))
  res.status(204).end()
})

authRoutes.post('/reset-password', limitFailures, async (req, res) => {
  const { token, password } = parseBody(ResetPasswordInput, req)
  await finishPasswordReset(token, password)
  res.status(204).end()
})
