import { Router } from 'express'
import mongoose from 'mongoose'
import { requireUser } from '../middleware/auth.js'
import Notification, { retentionSeconds } from '../models/Notification.js'

const router = Router()
const pageSize = 10

router.use(requireUser)

function inbox(user) {
  // TTL cleanup is asynchronous. Hide expired items immediately and check current privileges.
  const filter = { user: user._id, createdAt: { $gt: new Date(Date.now() - retentionSeconds * 1000) } }
  if (user.role !== 'admin') filter.staff = false
  return filter
}

router.get('/unread', async (request, response) => {
  // Keep the badge count bounded. The newest ID still changes when the count is capped.
  const [summary] = await Notification.aggregate([
    { $match: { ...inbox(request.user), read: false } },
    { $sort: { _id: -1 } },
    { $limit: 100 },
    { $group: { _id: null, count: { $sum: 1 }, newestUnreadId: { $first: '$_id' } } },
  ])
  response.json({ count: summary?.count ?? 0, newestUnreadId: summary?.newestUnreadId ?? null })
})

router.get('/', async (request, response) => {
  const { before } = request.query
  const filter = inbox(request.user)
  if (before !== undefined) {
    if (!mongoose.isObjectIdOrHexString(before)) return response.status(400).json({ message: 'Invalid notification cursor.' })
    filter._id = { $lt: before }
  }
  const items = await Notification.find(filter).select('kind target productName staff read createdAt')
    .sort({ _id: -1 }).limit(pageSize + 1).lean()
  response.json({ notifications: items.slice(0, pageSize), hasMore: items.length > pageSize })
})

router.patch('/read-all', async (request, response) => {
  const through = request.body?.through
  if (!mongoose.isObjectIdOrHexString(through)) return response.status(400).json({ message: 'Choose the newest notification.' })
  // Leave alerts that arrived after the visible list was loaded unread.
  await Notification.updateMany({ ...inbox(request.user), read: false, _id: { $lte: through } }, { $set: { read: true } })
  response.sendStatus(204)
})

router.patch('/:id/read', async (request, response) => {
  const { id } = request.params
  if (!mongoose.isObjectIdOrHexString(id)) return response.status(400).json({ message: 'Invalid notification ID.' })
  const result = await Notification.updateOne({ ...inbox(request.user), _id: id }, { $set: { read: true } })
  if (!result.matchedCount) return response.status(404).json({ message: 'Notification not found.' })
  response.sendStatus(204)
})

export default router
