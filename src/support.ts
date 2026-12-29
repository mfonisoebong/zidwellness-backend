import { ObjectId } from 'mongodb'
import type { SupportTopic } from './contract.ts'
import { db, nextNumber, type SupportRequest } from './db.ts'

type NewRequest = { userId: ObjectId | null; contact: SupportRequest['contact']; topic: SupportTopic; message: string; reference?: string }

export async function openSupportRequest({ reference, ...request }: NewRequest) {
  await db.supportRequests.insertOne({
    _id: new ObjectId(),
    ...request,
    number: `SR-${await nextNumber('support', 1000)}`,
    reference: reference || null,
    status: 'open',
    reply: null,
    createdAt: new Date(),
  })
}
