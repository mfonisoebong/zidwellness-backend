import type { FrequencyId } from './contract.ts'

// Everything runs on Nigerian time: UTC+1 all year, with no daylight saving.
const OFFSET = 60 * 60_000
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

export const startOfDay = (date: Date) => new Date(Math.floor((date.getTime() + OFFSET) / DAY) * DAY - OFFSET)

/** The calendar day in Nigeria, e.g. 2026-11-09. */
export const localDate = (date: Date) => new Date(date.getTime() + OFFSET).toISOString().slice(0, 10)

export const weekday = (date: Date) => new Date(date.getTime() + OFFSET).getUTCDay()

/** Monday, 00:00. */
export const startOfWeek = (date: Date) => new Date(startOfDay(date).getTime() - ((weekday(date) + 6) % 7) * DAY)

export function startOfMonth(date: Date) {
  const local = new Date(date.getTime() + OFFSET)
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - OFFSET)
}

/** The next time `day` comes round, always after today. */
export const nextWeekday = (from: Date, day: number) =>
  new Date(startOfDay(from).getTime() + (((day - weekday(from) + 6) % 7) + 1) * DAY)

/** Adds calendar months, keeping to the last day of shorter months (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(date: Date, months: number) {
  const local = new Date(date.getTime() + OFFSET)
  const day = local.getUTCDate()
  local.setUTCDate(1)
  local.setUTCMonth(local.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate()
  local.setUTCDate(Math.min(day, lastDay))
  return new Date(local.getTime() - OFFSET)
}

export function nextContribution(from: Date, frequency: FrequencyId) {
  switch (frequency) {
    case 'daily':
      return new Date(from.getTime() + DAY)
    case 'weekly':
      return new Date(from.getTime() + 7 * DAY)
    case 'monthly':
      return addMonths(from, 1)
    case 'quarterly':
      return addMonths(from, 3)
    case 'yearly':
      return addMonths(from, 12)
  }
}
