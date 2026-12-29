/** Adds the sample business settings without touching any accounts. */
import { config } from './config.ts'
import { client, createIndexes } from './db.ts'
import { addSampleSettings } from './sampleSettings.ts'

if (config.production) throw new Error('Sample settings must not be created in production.')

try {
  await createIndexes()
  const { added } = await addSampleSettings()
  console.log(added ? 'Sample business settings added.' : 'Business settings already exist, so nothing was changed.')
} finally {
  await client.close()
}
