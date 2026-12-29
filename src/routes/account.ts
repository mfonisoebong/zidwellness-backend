/** Notifications, support and group health for the signed-in person. */
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { MongoServerError, ObjectId } from 'mongodb'
import { currentUser } from '../auth.ts'
import { GroupInput, Groups, Notifications, SupportInput, SupportRequests } from '../contract.ts'
import { db } from '../db.ts'
import { HttpError, idParam, parseBody, send } from '../http.ts'
import { initials } from '../names.ts'
import { notify } from '../notify.ts'
import { isActive } from '../plans.ts'
import { openSupportRequest } from '../support.ts'

export const accountRoutes = Router()

async function listNotifications(userId: ObjectId): Promise<Notifications> {
  const notifications = await db.notifications.find({ userId }).sort({ createdAt: -1 }).limit(100).toArray()
  return {
    notifications: notifications.map(({ _id, message, link, readAt, createdAt }) => ({
      id: _id.toHexString(),
      message,
      link: link ?? null,
      read: readAt !== null,
      createdAt: createdAt.toISOString(),
    })),
  }
}

accountRoutes.get('/notifications', async (_req, res) => send(res, Notifications, await listNotifications(currentUser(res)._id)))

accountRoutes.post('/notifications/read', async (_req, res) => {
  const userId = currentUser(res)._id
  await db.notifications.updateMany({ userId, readAt: null }, { $set: { readAt: new Date() } })
  send(res, Notifications, await listNotifications(userId))
})

async function listSupport(userId: ObjectId): Promise<SupportRequests> {
  const requests = await db.supportRequests.find({ userId }).sort({ createdAt: -1 }).limit(50).toArray()
  return {
    requests: requests.map(({ _id, number, topic, message, reference, status, reply, createdAt }) => ({
      id: _id.toHexString(),
      number,
      topic,
      message,
      reference,
      status,
      reply,
      createdAt: createdAt.toISOString(),
    })),
  }
}

accountRoutes.get('/support', async (_req, res) => send(res, SupportRequests, await listSupport(currentUser(res)._id)))

accountRoutes.post('/support', async (req, res) => {
  const input = parseBody(SupportInput, req)
  const { _id: userId, fullName, email } = currentUser(res)
  if ((await db.supportRequests.countDocuments({ userId, status: 'open' })) >= 20) {
    throw new HttpError(429, 'You have a lot of open requests. Please wait for a reply first.')
  }
  await openSupportRequest({ userId, contact: { fullName, email }, ...input })
  send(res.status(201), SupportRequests, await listSupport(userId))
})

async function describeGroups(userId: ObjectId): Promise<Groups> {
  const [owned, memberships] = await Promise.all([db.groups.findOne({ ownerId: userId }), db.groupMembers.find({ userId }).toArray()])

  const members = owned ? await db.groupMembers.find({ groupId: owned._id }).sort({ joinedAt: 1 }).toArray() : []
  const joined = await db.groups.find({ _id: { $in: memberships.map((item) => item.groupId) } }).toArray()
  const memberIds = members.map((member) => member.userId)
  const [people, plans] = await Promise.all([
    db.users.find({ _id: { $in: [...memberIds, ...joined.map((group) => group.ownerId)] } }).toArray(),
    db.plans.find({ userId: { $in: memberIds } }).toArray(),
  ])
  const nameOf = (id: ObjectId) => people.find((person) => person._id.equals(id))?.fullName ?? 'Former member'

  return {
    owned: owned && {
      id: owned._id.toHexString(),
      name: owned.name,
      type: owned.type,
      inviteCode: owned.inviteCode,
      members: members.map((member) => {
        const plan = plans.find((item) => item.userId.equals(member.userId))
        const name = nameOf(member.userId)
        return {
          id: member._id.toHexString(),
          name,
          initials: initials(name),
          plan: !plan ? ('none' as const) : isActive(plan) ? ('active' as const) : ('pending' as const),
          joinedAt: member.joinedAt.toISOString(),
        }
      }),
    },
    joined: joined.map((group) => ({ id: group._id.toHexString(), name: group.name, type: group.type, organiser: nameOf(group.ownerId) })),
  }
}

accountRoutes.get('/groups', async (_req, res) => send(res, Groups, await describeGroups(currentUser(res)._id)))

accountRoutes.post('/groups', async (req, res) => {
  const input = parseBody(GroupInput, req)
  const ownerId = currentUser(res)._id
  try {
    await db.groups.insertOne({ _id: new ObjectId(), ownerId, ...input, inviteCode: randomBytes(12).toString('base64url'), createdAt: new Date() })
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) throw new HttpError(409, 'You already run a group.')
    throw error
  }
  send(res.status(201), Groups, await describeGroups(ownerId))
})

/** Stops the old link from working. */
accountRoutes.post('/groups/invite-code', async (_req, res) => {
  const ownerId = currentUser(res)._id
  const { matchedCount } = await db.groups.updateOne({ ownerId }, { $set: { inviteCode: randomBytes(12).toString('base64url') } })
  if (matchedCount === 0) throw new HttpError(404, 'You do not run a group yet.')
  send(res, Groups, await describeGroups(ownerId))
})

accountRoutes.delete('/groups/members/:id', async (req, res) => {
  const ownerId = currentUser(res)._id
  const group = await db.groups.findOne({ ownerId })
  if (!group) throw new HttpError(404, 'You do not run a group yet.')
  await db.groupMembers.deleteOne({ _id: idParam(req), groupId: group._id })
  send(res, Groups, await describeGroups(ownerId))
})

accountRoutes.post('/invites/:code/join', async (req, res) => {
  const user = currentUser(res)
  const group = await db.groups.findOne({ inviteCode: String(req.params.code) })
  if (!group) throw new HttpError(404, 'This invite link is not valid. Ask for a new one.')
  if (group.ownerId.equals(user._id)) throw new HttpError(409, 'This is your own group. Share the link with your members.')
  const { upsertedCount } = await db.groupMembers.updateOne(
    { groupId: group._id, userId: user._id },
    { $setOnInsert: { joinedAt: new Date() } },
    { upsert: true },
  )
  if (upsertedCount > 0) await notify(group.ownerId, `${user.fullName} joined ${group.name}.`, '/group')
  send(res, Groups, await describeGroups(user._id))
})

accountRoutes.post('/groups/:id/leave', async (req, res) => {
  const userId = currentUser(res)._id
  await db.groupMembers.deleteOne({ groupId: idParam(req), userId })
  send(res, Groups, await describeGroups(userId))
})
