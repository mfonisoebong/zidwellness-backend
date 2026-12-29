/** Pages that work without an account. */
import { Router } from 'express'
import { BusinessSettings, CardCheck, ContactInput, GroupInvite } from '../contract.ts'
import { db } from '../db.ts'
import { HttpError, parseBody, send } from '../http.ts'
import { limitLookups, limitSending } from '../limits.ts'
import { initials } from '../names.ts'
import { isActive } from '../plans.ts'
import { getSettings } from '../settings.ts'
import { openSupportRequest } from '../support.ts'

export const publicRoutes = Router()

publicRoutes.get('/settings', async (_req, res) => {
  const { payoutSetupUrl: _, ...settings } = await getSettings()
  send(res, BusinessSettings, settings)
})

publicRoutes.post('/contact', limitSending, async (req, res) => {
  const { message, ...contact } = parseBody(ContactInput, req)
  await openSupportRequest({ userId: null, contact, topic: 'general', message })
  res.status(204).end()
})

publicRoutes.get('/cards/:token', limitLookups, async (req, res) => {
  const person = await db.beneficiaries.findOne({ cardToken: String(req.params.token) })
  const plan = person && (await db.plans.findOne({ userId: person.userId }))
  if (!person?.memberNumber || !plan) throw new HttpError(404, 'This health card is not valid.')
  send(res, CardCheck, {
    name: person.name,
    initials: initials(person.name),
    memberNumber: person.memberNumber,
    plan: plan.plan,
    active: person.status === 'active' && isActive(plan),
    checkedAt: new Date().toISOString(),
  })
})

publicRoutes.get('/invites/:code', limitLookups, async (req, res) => {
  const group = await db.groups.findOne({ inviteCode: String(req.params.code) })
  const owner = group && (await db.users.findOne({ _id: group.ownerId }))
  if (!group || !owner) throw new HttpError(404, 'This invite link is not valid. Ask for a new one.')
  send(res, GroupInvite, { name: group.name, type: group.type, organiser: owner.fullName })
})
