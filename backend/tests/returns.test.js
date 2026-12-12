import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import cookieParser from 'cookie-parser'
import express from 'express'
import mongoose from 'mongoose'
import { connectDatabase } from '../config/database.js'
import { allowedStatuses } from '../controllers/orderController.js'
import { customerOrder } from '../controllers/returnController.js'
import { handleError } from '../middleware/errors.js'
import Order from '../models/Order.js'
import Product, { StockChange } from '../models/Product.js'
import User from '../models/User.js'
import adminRoutes from '../routes/adminRoutes.js'
import orderRoutes from '../routes/orderRoutes.js'
import { createSession } from '../utils/session.js'

test('a pending or rejected request cannot be bypassed by changing order status', () => {
  for (const [status, expected] of [['pending', []], ['rejected', []], ['approved', ['returned']]]) {
    assert.deepEqual(allowedStatuses({ orderStatus: 'delivered', returnRequest: { status } }), expected)
  }
  assert.deepEqual(allowedStatuses({ orderStatus: 'delivery_failed' }), ['returned'])
  assert.deepEqual(allowedStatuses({ orderStatus: 'delivered' }), ['returned'])
})

test('customer refund history includes only the date and amount', () => {
  const order = customerOrder({
    orderStatus: 'returned', paymentStatus: 'paid', returnRequest: { status: 'received', reviewedBy: 'private' },
    refunds: [{ amount: 100, refundedOn: '2026-01-02', actor: 'private', reason: 'internal', _id: 'private' }],
  })
  assert.equal(order.returnRequest.reviewedBy, undefined)
  assert.deepEqual(order.refunds, [{ amount: 100, refundedOn: '2026-01-02' }])
})

// Opt in with a local test replica set. Never load the application's .env or database.
const port = process.env.BUYORA_TEST_PORT
test('return and refund API with MongoDB transactions', { skip: !port }, async (t) => {
  assert.match(port, /^\d{1,5}$/)
  const db = 'buyora_test_' + randomUUID().replaceAll('-', '')
  process.env.JWT_SECRET = randomUUID()
  t.after(async () => {
    try {
      if (mongoose.connection.name === db) await mongoose.connection.dropDatabase()
    } finally {
      await mongoose.disconnect()
    }
  })
  await connectDatabase('mongodb://127.0.0.1:' + port + '/' + db + '?directConnection=true')
  const app = express()
  app.use(cookieParser(), express.json())
  app.use('/admin', adminRoutes)
  app.use('/orders', orderRoutes)
  app.use(handleError)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())

  async function client(name, role = 'customer') {
    const user = await User.create({ name, email: name + '@example.test', role, passwordHash: 'unused' })
    const token = await createSession(user.id)
    async function call(method, path, body) {
      return fetch('http://127.0.0.1:' + server.address().port + path, {
        method, headers: { cookie: 'buyora_session=' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    }
    return { user, call, get: async (path) => (await call('GET', path)).json() }
  }
  const buyer = await client('buyer')
  const stranger = await client('stranger')
  const admin = await client('manager', 'admin')
  const product = await Product.create({
    name: 'Lamp', description: 'Desk lamp', price: 50000, stock: 3,
    category: new mongoose.Types.ObjectId(), images: ['https://example.test/lamp'],
  })
  const createOrder = (overrides = {}) => Order.create({
    user: buyer.user.id, orderStatus: 'delivered', paymentStatus: 'paid', paidAt: new Date('2025-01-01'),
    orderItems: [{ product: product.id, name: product.name, quantity: 2, price: product.price }],
    shippingAddress: { name: 'Buyer', phone: '0770000000', street: 'Main St', city: 'Jaffna', postalCode: '40000', country: 'Sri Lanka' },
    subtotal: 100000, shippingFee: 35000, totalAmount: 135000, ...overrides,
  })
  const request = { reason: 'Damaged item', details: 'Broken shade' }
  const approve = { status: 'approved', message: 'Please bring the order to our shop.' }
  const receive = { status: 'returned', restock: true }
  const refund = { amount: '500', refundedOn: '2025-01-03', reason: 'internal', refundId: randomUUID() }
  const updates = '/orders/return-updates'

  await t.test('owner, eligibility, duplicate requests and admin queue', async () => {
    const unpaid = await createOrder({ paymentStatus: 'pending' })
    const shipped = await createOrder({ orderStatus: 'shipped' })
    for (const order of [unpaid, shipped]) {
      assert.equal((await buyer.call('POST', '/orders/' + order.id + '/return-request', request)).status, 409)
    }
    const order = await createOrder({ paidAt: undefined })
    const path = '/orders/' + order.id + '/return-request'
    assert.equal((await stranger.call('POST', path, request)).status, 404)
    assert.equal((await buyer.call('POST', path, { reason: 'Other', details: ' ' })).status, 400)
    assert.equal((await buyer.call('PATCH', '/admin' + path, approve)).status, 403)
    const duplicates = await Promise.all([buyer.call('POST', path, request), buyer.call('POST', path, request)])
    assert.deepEqual(duplicates.map((r) => r.status).sort(), [200, 201])
    assert.equal((await buyer.call('POST', path, { reason: 'Wrong item' })).status, 409)
    assert.equal((await admin.get('/admin/orders?returnStatus=pending')).total, 1)
    assert.equal((await admin.get('/admin/overview')).pendingReturnCount, 1)
    assert.equal((await admin.call('PATCH', '/admin/orders/' + order.id + '/status', receive)).status, 409)
    assert.equal((await admin.call('PATCH', '/admin' + path, { status: 'rejected', message: ' ' })).status, 400)
    assert.equal((await admin.call('PATCH', '/admin' + path, { status: 'rejected', message: 'Wrong order number.' })).status, 204)
    assert.equal((await admin.call('PATCH', '/admin' + path, approve)).status, 409)
    assert.equal((await admin.call('PATCH', '/admin/orders/' + order.id + '/status', receive)).status, 409)
    assert.deepEqual((await Order.findById(order.id)).updatedAt, order.updatedAt)
    assert.equal((await buyer.get('/orders/' + order.id)).order.returnRequest.message, 'Wrong order number.')
  })

  await t.test('approval, receipt, stock, refund limits, privacy and stale notifications', async () => {
    const order = await createOrder()
    const path = '/orders/' + order.id
    const staff = '/admin' + path
    await buyer.call('POST', path + '/return-request', request)
    const decisions = await Promise.all([1, 2].map(() => admin.call('PATCH', staff + '/return-request', approve)))
    assert.deepEqual(decisions.map((r) => r.status).sort(), [204, 409])
    assert.equal((await Product.findById(product.id)).stock, 3)
    assert.equal((await admin.call('POST', staff + '/refunds', refund)).status, 409)
    const before = (await buyer.get(updates)).orders.find((item) => item._id === order.id)
    assert.equal(before.returnUpdate.kind, 'approved')
    assert.deepEqual((await stranger.get(updates)).orders, [])
    assert.equal((await stranger.call('GET', path)).status, 404)
    const receipts = await Promise.all([1, 2].map(() => admin.call('PATCH', staff + '/status', receive)))
    assert.deepEqual(receipts.map((r) => r.status), [204, 204])
    assert.equal((await Product.findById(product.id)).stock, 5)
    assert.equal(await StockChange.countDocuments({ order: order.id, reason: 'return' }), 1)
    assert.equal((await admin.call('PATCH', staff + '/status', { ...receive, restock: false })).status, 409)
    assert.equal((await admin.call('POST', staff + '/refunds', refund)).status, 201)
    assert.equal((await admin.call('POST', staff + '/refunds', refund)).status, 200)
    assert.equal((await admin.call('POST', staff + '/refunds', { ...refund, amount: '501' })).status, 409)
    const refunds = await Promise.all([1, 2].map(() =>
      admin.call('POST', staff + '/refunds', { ...refund, amount: '850', refundId: randomUUID() })))
    assert.deepEqual(refunds.map((r) => r.status).sort(), [201, 409])
    const { order: visible } = await buyer.get(path)
    assert.equal(visible.returnRequest.status, 'received')
    assert.equal(visible.returnRequest.reviewedBy, undefined)
    assert.equal(visible.returnUpdate, undefined)
    assert.deepEqual(visible.refunds.map((item) => item.amount), [50000, 85000])
    assert.deepEqual(Object.keys(visible.refunds[0]).sort(), ['amount', 'refundedOn'])
    await buyer.call('DELETE', path + '/return-updates/' + before.returnUpdate._id)
    const after = (await buyer.get(updates)).orders.find((item) => item._id === order.id)
    assert.equal(after.returnUpdate.kind, 'refund')
    assert.deepEqual(Object.keys(after).sort(), ['_id', 'returnUpdate'])
    await buyer.call('DELETE', path + '/return-updates/' + after.returnUpdate._id)
    assert.equal((await buyer.get(updates)).orders.some((item) => item._id === order.id), false)
  })

  await t.test('a missing item rolls back the entire receipt, notification and stock change', async () => {
    const order = await createOrder({ orderItems: [product._id, new mongoose.Types.ObjectId()].map((id) =>
      ({ product: id, name: 'Lamp', quantity: 1, price: product.price })) })
    const path = '/orders/' + order.id
    await buyer.call('POST', path + '/return-request', request)
    await admin.call('PATCH', '/admin' + path + '/return-request', approve)
    const stock = (await Product.findById(product.id)).stock
    assert.equal((await admin.call('PATCH', '/admin' + path + '/status', receive)).status, 409)
    const current = await Order.findById(order.id).select('+returnUpdate')
    assert.equal(current.orderStatus, 'delivered')
    assert.equal(current.returnRequest.status, 'approved')
    assert.equal(current.returnUpdate.kind, 'approved')
    assert.equal((await Product.findById(product.id)).stock, stock)
    assert.equal(await StockChange.countDocuments({ order: order.id }), 0)
  })

  await t.test('manual returns still work without restocking or refunding a failed delivery', async () => {
    const order = await createOrder({ orderStatus: 'delivery_failed', paymentStatus: 'pending', paidAt: undefined })
    const staff = '/admin/orders/' + order.id
    assert.equal((await admin.call('PATCH', staff + '/status', { ...receive, restock: false })).status, 204)
    assert.equal(await StockChange.countDocuments({ order: order.id }), 0)
    assert.equal((await admin.call('POST', staff + '/refunds', refund)).status, 409)
  })
})
