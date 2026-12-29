import cookieParser from 'cookie-parser'
import express from 'express'
import helmet from 'helmet'
import { config } from './config.ts'
import { database } from './db.ts'
import { handleErrors } from './http.ts'
import { authRoutes } from './routes/auth.ts'
import { internalRoutes } from './routes/internal.ts'
import { memberRoutes } from './routes/member.ts'
import { proRoutes } from './routes/pro.ts'
import { publicRoutes } from './routes/public.ts'

export const app = express()

app.set('trust proxy', config.trustProxy)
app.use(helmet())
app.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
app.use(express.json({ limit: '50kb' }))
app.use(cookieParser())

app.get('/health', async (_req, res) => {
  await database.command({ ping: 1 })
  res.json({ ok: true })
})
app.use('/auth', authRoutes)
app.use('/pro', proRoutes)
app.use('/internal', internalRoutes)
app.use(publicRoutes)
app.use(memberRoutes)
app.use((_req, res) => {
  res.status(404).json({ error: { message: 'Not found.' } })
})
app.use(handleErrors)
