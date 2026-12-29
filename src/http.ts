import type { ErrorRequestHandler, Request, Response } from 'express'
import { ObjectId } from 'mongodb'
import multer from 'multer'
import type { z } from 'zod'

/** An error whose message is safe and useful to show to the person using the app. */
export class HttpError extends Error {
  readonly status: number
  readonly fields?: Record<string, string>

  constructor(status: number, message: string, fields?: Record<string, string>) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

export function parseBody<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  const result = schema.safeParse(req.body)
  if (result.success) return result.data
  const fields: Record<string, string> = {}
  for (const issue of result.error.issues) fields[issue.path.join('.')] ??= issue.message
  throw new HttpError(400, 'Check the highlighted details and try again.', fields)
}

export function idParam(req: Request, name = 'id') {
  const value = String(req.params[name])
  if (!/^[0-9a-f]{24}$/.test(value)) throw new HttpError(404, 'Not found.')
  return new ObjectId(value)
}

/** Sends a response, checked at compile time against the contract. */
export function send<T extends z.ZodType>(res: Response, _schema: T, body: z.infer<T>) {
  res.json(body)
}

export const handleErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { message: error.message, fields: error.fields } })
  } else if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE'
    res.status(tooLarge ? 413 : 400).json({ error: { message: tooLarge ? 'That file is over 10 MB.' : 'Upload one file at a time.' } })
  } else if (typeof error?.status === 'number' && error.status < 500) {
    // Raised by Express itself, e.g. malformed JSON.
    res.status(error.status).json({ error: { message: 'That request could not be read.' } })
  } else {
    console.error(error)
    res.status(500).json({ error: { message: 'Something went wrong. Please try again.' } })
  }
}
