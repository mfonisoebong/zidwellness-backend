import { app } from './app.ts'
import { config } from './config.ts'
import { client, createIndexes } from './db.ts'

try {
  await client.connect()
  await createIndexes()
} catch (error) {
  console.error('Could not connect to MongoDB. Is it running? Try: pnpm db:up')
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

const server = app.listen(config.port, (error) => {
  if (error) {
    console.error(error.message)
    process.exit(1)
  }
  console.log(`Zidwellness API on http://localhost:${config.port}`)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => void client.close().then(() => process.exit(0)))
    server.closeIdleConnections()
  })
}
