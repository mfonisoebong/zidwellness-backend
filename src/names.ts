const TITLE = /^(mr|mrs|miss|ms|dr|prof)\.?\s+/i

export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0]

export function initials(fullName: string) {
  const parts = fullName.trim().replace(TITLE, '').split(/\s+/)
  const last = parts.length > 1 ? parts[parts.length - 1] : ''
  return `${parts[0][0] ?? ''}${last[0] ?? ''}`.toUpperCase()
}

/** "Mrs Folake A." becomes "Mrs Folake". */
export const withoutSurname = (name: string) => name.trim().replace(/\s+\S+$/, '') || name
