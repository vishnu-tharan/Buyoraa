import assert from 'node:assert/strict'
import test from 'node:test'
import { validateCartItems } from '../controllers/cartController.js'
import { nextStatuses } from '../controllers/orderController.js'
import { requireAdmin } from '../middleware/auth.js'
import { readDiscountCode } from '../models/Order.js'
import { readAddress, readDeliveryDetails, readPhone } from '../utils/address.js'
import { escapeSearch, limitedEditDistance, readPage, readRupees, readSriLankaDate } from '../utils/query.js'

test('readPage accepts whole numbers from 1 to 1000', () => {
  assert.equal(readPage(), 1)
  assert.equal(readPage('1'), 1)
  assert.equal(readPage('1000'), 1000)
  assert.equal(readPage('0'), null)
  assert.equal(readPage('1001'), null)
  assert.equal(readPage('1.5'), null)
  assert.equal(readPage(['1']), null)
})

test('escapeSearch escapes regex special characters', () => {
  assert.equal(escapeSearch('lamp (LED) + 2*'), 'lamp \\(LED\\) \\+ 2\\*')
})

test('limitedEditDistance measures edits and transpositions within the limit', () => {
  assert.equal(limitedEditDistance('lamp', 'lamp', 1), 0)
  assert.equal(limitedEditDistance('keybord', 'keyboard', 1), 1)
  assert.equal(limitedEditDistance('lmap', 'lamp', 1), 1)
  assert.equal(limitedEditDistance('mug', 'backpack', 2), 3)
})

test('readSriLankaDate parses valid dates in Sri Lanka time and rejects invalid dates', () => {
  assert.equal(readSriLankaDate('2026-11-29')?.toISOString(), '2026-11-28T18:30:00.000Z')
  assert.equal(readSriLankaDate('2026-02-30'), null)
  assert.equal(readSriLankaDate('29-11-2026'), null)
})

test('readRupees converts trimmed rupee strings to integer cents', () => {
  assert.equal(readRupees('0'), 0)
  assert.equal(readRupees(' 500 '), 50000)
  assert.equal(readRupees('500.5'), 50050)
  assert.equal(readRupees('1299.95'), 129995)
  assert.equal(readRupees('12345678901', 10), null)
  assert.equal(readRupees('-10'), null)
  assert.equal(readRupees('10.999'), null)
  assert.equal(readRupees(500), null)
})

test('readDiscountCode trims, uppercases, and validates discount codes', () => {
  assert.equal(readDiscountCode(''), '')
  assert.equal(readDiscountCode('  save-500  '), 'SAVE-500')
  assert.equal(readDiscountCode('ab'), null)
  assert.equal(readDiscountCode('-SAVE500'), null)
  assert.equal(readDiscountCode('SAVE 500'), null)
  assert.equal(readDiscountCode(12345), null)
})

test('readAddress, readPhone, and readDeliveryDetails validate and trim delivery input', () => {
  const shippingAddress = {
    name: '  Asha Perera  ',
    phone: ' +94 77 123 4567 ',
    street: ' 12 Temple Road ',
    city: ' Jaffna ',
    postalCode: ' 40000 ',
    country: ' Sri Lanka ',
  }

  assert.deepEqual(readAddress(shippingAddress), {
    street: '12 Temple Road',
    city: 'Jaffna',
    postalCode: '40000',
    country: 'Sri Lanka',
  })
  assert.equal(readPhone('+94 77 123 4567'), '+94 77 123 4567')
  assert.equal(readPhone('123'), null)
  assert.equal(readPhone('077-abc-1234'), null)

  const details = readDeliveryDetails({ shippingAddress, deliveryInstructions: '  Call at gate  ' })
  assert.equal(details.error, undefined)
  assert.equal(details.delivery.name, 'Asha Perera')
  assert.equal(details.instructions, 'Call at gate')

  const tooLong = readDeliveryDetails({ shippingAddress, deliveryInstructions: 'x'.repeat(301) })
  assert.ok(tooLong.error)
})

test('validateCartItems normalizes valid items and rejects duplicates or invalid quantities', () => {
  const idA = '64F0B7090000000000000001'
  const idB = '64f0b7090000000000000002'

  assert.deepEqual(validateCartItems([{ productId: idA, quantity: 2 }, { productId: idB, quantity: 1 }]), {
    items: [
      { productId: idA.toLowerCase(), quantity: 2 },
      { productId: idB, quantity: 1 },
    ],
  })
  assert.ok(validateCartItems([{ productId: idA, quantity: 1 }, { productId: idA.toLowerCase(), quantity: 2 }]).error)
  assert.ok(validateCartItems([{ productId: 'not-an-id', quantity: 1 }]).error)
  assert.ok(validateCartItems([{ productId: idB, quantity: 0 }]).error)
  assert.ok(validateCartItems([{ productId: idB, quantity: 100 }]).error)
})

test('nextStatuses keeps terminal order states locked', () => {
  assert.deepEqual(nextStatuses.pending, ['confirmed', 'cancelled'])
  assert.deepEqual(nextStatuses.delivered, ['returned'])
  assert.deepEqual(nextStatuses.returned, [])
  assert.deepEqual(nextStatuses.cancelled, [])
})

test('requireAdmin blocks customers and allows admins', () => {
  let statusCode
  let payload
  const response = {
    status(code) {
      statusCode = code
      return { json(body) { payload = body } }
    },
  }

  let called = false
  requireAdmin({ user: { role: 'customer' } }, response, () => { called = true })
  assert.equal(called, false)
  assert.equal(statusCode, 403)
  assert.equal(payload.message, 'Administrator access is required.')

  requireAdmin({ user: { role: 'admin' } }, response, () => { called = true })
  assert.equal(called, true)
})
