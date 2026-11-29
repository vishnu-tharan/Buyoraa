export function readPage(value = '1') {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  const page = Number(value)
  return page >= 1 && page <= 1000 ? page : null
}

export function escapeSearch(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function limitedEditDistance(source, target, limit) {
  const from = Array.from(source)
  const to = Array.from(target)
  const overLimit = limit + 1
  if (Math.abs(from.length - to.length) > limit) return overLimit

  let previous = Array.from({ length: to.length + 1 }, (_, index) => index)
  let beforePrevious
  for (let row = 1; row <= from.length; row += 1) {
    const current = Array(to.length + 1).fill(overLimit)
    current[0] = row
    // A path within the edit limit never strays farther than this from the diagonal.
    const first = Math.max(1, row - limit)
    const last = Math.min(to.length, row + limit)
    for (let column = first; column <= last; column += 1) {
      const substitution = from[row - 1] === to[column - 1] ? 0 : 1
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + substitution)
      if (row > 1 && column > 1 && from[row - 1] === to[column - 2] && from[row - 2] === to[column - 1]) {
        current[column] = Math.min(current[column], beforePrevious[column - 2] + 1)
      }
    }
    beforePrevious = previous
    previous = current
  }
  return Math.min(previous[to.length], overLimit)
}

export const dayMs = 24 * 60 * 60 * 1000

export function readSriLankaDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const midnight = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== value) return null
  return new Date(`${value}T00:00:00+05:30`)
}

export function readRupees(value, maxWholeDigits = 14) {
  if (typeof value !== 'string') return null
  const clean = value.trim()
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(clean)) return null
  const [rupees, cents = ''] = clean.split('.')
  if (rupees.length > maxWholeDigits) return null
  const amount = Number(rupees) * 100 + Number(cents.padEnd(2, '0'))
  return Number.isSafeInteger(amount) ? amount : null
}
