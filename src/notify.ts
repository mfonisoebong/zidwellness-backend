import { ObjectId } from 'mongodb'
import { db } from './db.ts'

/** `link` is the page of the app that the notification opens. */
export const notify = (userId: ObjectId, message: string, link?: string) =>
  db.notifications.insertOne({ _id: new ObjectId(), userId, message, link, readAt: null, createdAt: new Date() })
