import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import cookieParser from 'cookie-parser'
import express from 'express'
import mongoose from 'mongoose'
import { connectDatabase } from '../config/database.js'
import { allowedStatuses } from '../controllers/orderController.js'
import { customerOrder } from '../controllers/returnController.js'
import { handleError } from '../middleware/errors.js'
import Order from '../models/Order.js'
import Category from '../models/Category.js'
import Notification, { retentionSeconds } from '../models/Notification.js'
import Wishlist from '../models/Wishlist.js'
import Product, { StockChange } from '../models/Product.js'
import User from '../models/User.js'
import adminRoutes from '../routes/adminRoutes.js'
import orderRoutes from '../routes/orderRoutes.js'
import notificationRoutes from '../routes/notificationRoutes.js'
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
test('orders, returns and notifications with MongoDB transactions', { skip: !port }, async (t) => {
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
  app.use('/notifications', notificationRoutes)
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

  async function waitForAlerts(filter, count) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await Notification.countDocuments(filter) >= count) break
      await delay(20)
    }
    assert.equal(await Notification.countDocuments(filter), count)
  }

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
    await waitForAlerts({ target: order.id, user: buyer.user.id, kind: 'return_rejected' }, 1)
    await waitForAlerts({ target: order.id, user: admin.user.id, kind: 'return_requested' }, 1)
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
    await waitForAlerts({ target: order.id, user: buyer.user.id, kind: 'return_approved' }, 1)
    const approval = (await buyer.get('/notifications')).notifications.find((item) => item.target === order.id)
    assert.equal(approval.kind, 'return_approved')
    assert.deepEqual((await stranger.get('/notifications')).notifications, [])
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
    assert.equal((await Order.collection.findOne({ _id: order._id })).returnUpdate, undefined)
    await waitForAlerts({ target: order.id, user: buyer.user.id }, 4)
    assert.equal((await buyer.call('PATCH', '/notifications/' + approval._id + '/read')).status, 204)
    const history = (await buyer.get('/notifications')).notifications.filter((item) => item.target === order.id)
    assert.deepEqual(history.map((item) => item.kind).sort(), ['refund', 'refund', 'return_approved', 'returned'])
    assert.deepEqual(history.filter((item) => item.read).map((item) => item._id), [approval._id])
    assert.ok(!JSON.stringify(history).includes('internal'))
  })

  await t.test('legacy return alerts stay private without changing existing order data', async () => {
    const order = await createOrder({ checkoutKey: randomUUID(), checkoutFingerprint: 'private' })
    const legacy = { kind: 'approved', at: new Date() }
    await Order.collection.updateOne({ _id: order._id }, { $set: { returnUpdate: legacy } })
    for (const path of ['/orders/', '/admin/orders/']) {
      const { order: visible } = await (path === '/orders/' ? buyer : admin).get(path + order.id)
      assert.equal(visible.returnUpdate, undefined)
      assert.equal(visible.checkoutKey, undefined)
      assert.equal(visible.checkoutFingerprint, undefined)
      assert.equal(visible.totalAmount, order.totalAmount)
    }
    assert.deepEqual((await Order.collection.findOne({ _id: order._id })).returnUpdate, legacy)
    assert.equal(await Notification.countDocuments({ target: order.id }), 0)
  })

  await t.test('a missing item rolls back the entire receipt, notification and stock change', async () => {
    const order = await createOrder({ orderItems: [product._id, new mongoose.Types.ObjectId()].map((id) =>
      ({ product: id, name: 'Lamp', quantity: 1, price: product.price })) })
    const path = '/orders/' + order.id
    await buyer.call('POST', path + '/return-request', request)
    await admin.call('PATCH', '/admin' + path + '/return-request', approve)
    const stock = (await Product.findById(product.id)).stock
    assert.equal((await admin.call('PATCH', '/admin' + path + '/status', receive)).status, 409)
    const current = await Order.collection.findOne({ _id: order._id })
    assert.equal(current.orderStatus, 'delivered')
    assert.equal(current.returnRequest.status, 'approved')
    assert.equal(current.returnUpdate, undefined)
    await waitForAlerts({ target: order.id, user: buyer.user.id, kind: 'return_approved' }, 1)
    assert.equal(await Notification.countDocuments({ target: order.id, kind: 'returned' }), 0)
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

  await t.test('checkout retries, stock thresholds, cancellation and followed products', async () => {
    const shopper = await client('shopper')
    const category = await Category.create({ name: 'Electronics', slug: 'electronics' })
    const fields = { name: 'Headphones', description: 'Test', category: category.id, stock: 6,
      price: 10000, images: ['https://example.test/product'] }
    const item = await Product.create(fields)
    const checkout = (quantity) => ({
      items: [{ productId: item.id, quantity }], expectedTotal: quantity * item.price + 35000,
      checkoutKey: randomUUID(),
      shippingAddress: { name: 'Buyer', phone: '0770000000', street: 'Station Rd', city: 'Jaffna', postalCode: '40000', country: 'Sri Lanka' },
    })
    const first = checkout(1)
    const placed = await shopper.call('POST', '/orders', first)
    assert.equal(placed.status, 201)
    const { orderId } = (await placed.json()).receipt
    assert.equal((await shopper.call('POST', '/orders', first)).status, 200)
    await waitForAlerts({ target: orderId }, 2)
    assert.equal(await Notification.countDocuments({ user: shopper.user.id, kind: 'placed', target: orderId }), 1)
    assert.equal(await Notification.countDocuments({ user: admin.user.id, kind: 'new_order', target: orderId }), 1)
    await waitForAlerts({ target: item.id, user: admin.user.id, kind: 'low_stock' }, 1)
    const second = await shopper.call('POST', '/orders', checkout(5))
    assert.equal(second.status, 201)
    const secondId = (await second.json()).receipt.orderId
    await waitForAlerts({ target: item.id, user: admin.user.id, kind: 'sold_out' }, 1)
    await Wishlist.create({ user: stranger.user.id, stockAlerts: [item._id] })
    for (let i = 0; i < 2; i++) assert.equal((await shopper.call('PATCH', '/orders/' + secondId + '/cancel')).status, 204)
    await waitForAlerts({ target: item.id, kind: 'back_in_stock', user: stranger.user.id }, 1)
    assert.equal(await Notification.countDocuments({ target: item.id, user: shopper.user.id }), 0)
    assert.equal(await Notification.countDocuments({ target: secondId, kind: 'customer_cancelled', user: admin.user.id }), 1)
    assert.equal(await Notification.countDocuments({ target: secondId, kind: 'cancelled', user: shopper.user.id }), 1)
    for (const status of ['confirmed', 'shipped', 'delivered']) {
      assert.equal((await admin.call('PATCH', '/admin/orders/' + orderId + '/status', { status })).status, 204)
      await waitForAlerts({ target: orderId, user: shopper.user.id, kind: status }, 1)
    }
    for (const stock of [0, 8, 4, 3]) {
      const version = (await Product.findById(item.id)).__v
      assert.equal((await admin.call('PUT', '/admin/products/' + item.id, { ...fields, stock, version })).status, 200)
    }
    await waitForAlerts({ target: item.id, user: admin.user.id, kind: 'sold_out' }, 2)
    await waitForAlerts({ target: item.id, user: admin.user.id, kind: 'low_stock' }, 2)
    await waitForAlerts({ target: item.id, user: stranger.user.id, kind: 'back_in_stock' }, 2)
    assert.equal((await stranger.get('/notifications')).notifications[0].productName, item.name)
    await Wishlist.updateOne({ user: stranger.user.id }, { $pull: { stockAlerts: item._id } })
    for (const stock of [0, 7]) {
      const version = (await Product.findById(item.id)).__v
      assert.equal((await admin.call('PUT', '/admin/products/' + item.id, { ...fields, stock, version })).status, 200)
    }
    await waitForAlerts({ target: item.id, user: admin.user.id, kind: 'sold_out' }, 3)
    assert.equal(await Notification.countDocuments({ target: item.id, user: stranger.user.id }), 2)
  })

  await t.test('checkout still commits when notification writes fail', async (t) => {
    const shopper = await client('offline-alerts')
    const failed = t.mock.method(Notification, 'bulkWrite', async () => { throw new Error('Simulated failure') })
    const log = t.mock.method(console, 'error', () => {})
    const before = (await Product.findById(product.id)).stock
    const result = await shopper.call('POST', '/orders', {
      items: [{ productId: product.id, quantity: 1 }], expectedTotal: product.price + 35000,
      checkoutKey: randomUUID(),
      shippingAddress: { name: 'Buyer', phone: '0770000000', street: 'Station Rd', city: 'Jaffna', postalCode: '40000', country: 'Sri Lanka' },
    })
    assert.equal(result.status, 201)
    for (let i = 0; i < 100 && !log.mock.callCount(); i++) await delay(20)
    assert.equal(failed.mock.callCount(), 1)
    assert.equal(log.mock.callCount(), 1)
    assert.equal((await Product.findById(product.id)).stock, before - 1)
    assert.equal(await Order.countDocuments({ user: shopper.user.id }), 1)
  })

  await t.test('the newest unread ID advances even when the badge count stays capped', async () => {
    const viewer = await client('large-inbox')
    const summary = () => viewer.get('/notifications/unread')
    assert.deepEqual(await summary(), { count: 0, newestUnreadId: null })
    const base = { user: viewer.user.id, staff: false, target: product.id, kind: 'back_in_stock', productName: 'Lamp' }
    const entries = await Notification.insertMany(Array.from({ length: 100 }, (_, i) => ({ ...base, event: 'alert-' + i })))
    assert.deepEqual(await summary(), { count: 100, newestUnreadId: entries.at(-1).id })
    const next = await Notification.create({ ...base, event: 'alert-100' })
    await Notification.create({ ...base, event: 'staff-only', staff: true })
    await Notification.create({ ...base, event: 'other-user', user: buyer.user.id })
    await Notification.create({ ...base, event: 'expired', createdAt: new Date(0) })
    assert.deepEqual(await summary(), { count: 100, newestUnreadId: next.id })
    assert.equal((await viewer.get('/notifications')).notifications[0]._id, next.id)
    assert.equal((await viewer.call('PATCH', '/notifications/' + next.id + '/read')).status, 204)
    assert.deepEqual(await summary(), { count: 100, newestUnreadId: entries.at(-1).id })
    assert.equal((await viewer.call('PATCH', '/notifications/read-all', { through: next.id })).status, 204)
    assert.deepEqual(await summary(), { count: 0, newestUnreadId: null })
  })

  await t.test('private inbox, TTL, pagination, role changes and marking a snapshot read', async () => {
    const viewer = await client('viewer')
    const indexes = await Notification.collection.indexes()
    assert.ok(indexes.some((index) => index.key.createdAt === 1 && index.expireAfterSeconds === 2592000))
    const base = { user: viewer.user.id, staff: false, target: product.id, kind: 'back_in_stock', productName: 'Lamp' }
    await Notification.insertMany(Array.from({ length: 12 }, (_, i) => ({ ...base, event: 'test-' + i })))
    await Notification.create({ ...base, event: 'expired', createdAt: new Date(Date.now() - retentionSeconds * 1000 - 5000) })
    await Notification.create({ ...base, event: 'staff', staff: true })
    assert.equal((await fetch('http://127.0.0.1:' + server.address().port + '/notifications')).status, 401)
    assert.equal((await viewer.get('/notifications/unread')).count, 12)
    assert.equal((await viewer.call('GET', '/notifications?before=bad')).status, 400)
    const page = await viewer.get('/notifications')
    assert.equal(page.notifications.length, 10)
    assert.equal(page.hasMore, true)
    const next = await viewer.get('/notifications?before=' + page.notifications.at(-1)._id)
    assert.equal(next.notifications.length, 2)
    assert.equal(next.hasMore, false)
    assert.equal(new Set([...page.notifications, ...next.notifications].map((item) => item._id)).size, 12)
    const id = page.notifications[0]._id
    const read = '/notifications/' + id + '/read'
    assert.equal((await buyer.call('PATCH', read)).status, 404)
    assert.equal((await viewer.call('PATCH', read)).status, 204)
    assert.equal((await viewer.call('PATCH', read)).status, 204)
    assert.equal((await viewer.get('/notifications/unread')).count, 11)
    await Notification.create({ ...base, event: 'new' })
    assert.equal((await viewer.call('PATCH', '/notifications/read-all', { through: id })).status, 204)
    assert.equal((await viewer.get('/notifications/unread')).count, 1)
    assert.equal((await viewer.get('/notifications')).notifications[0].read, false)
    await User.updateOne({ _id: viewer.user.id }, { role: 'admin' })
    assert.equal((await viewer.get('/notifications/unread')).count, 2)
    await User.updateOne({ _id: viewer.user.id }, { role: 'customer' })
    assert.equal((await viewer.get('/notifications/unread')).count, 1)
  })
})
