import { createTransport } from 'nodemailer'
import { config } from './config.ts'

const transport = config.smtpUrl === null ? null : createTransport(config.smtpUrl)

export async function sendMail(to: string, subject: string, text: string) {
  if (transport) {
    await transport.sendMail({ from: config.mailFrom, to, subject, text })
  } else if (config.production) {
    // Never log the contents: they can hold a reset link.
    console.error('An email was not sent because SMTP_URL is not set.')
  } else {
    console.log(`\nEmail to ${to} (not sent, SMTP_URL is empty)\n${subject}\n${text}\n`)
  }
}
