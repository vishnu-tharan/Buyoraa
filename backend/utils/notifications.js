import Notification from '../models/Notification.js'
import { restockStockLimit } from '../models/Product.js'
import User from '../models/User.js'
import Wishlist from '../models/Wishlist.js'

// Call only after a successful write or transaction. A failed alert must never
// invalidate an order. Replaying the same event preserves the original read flag.
export function notify(events) {
  if (!events.length) return
  deliver(events).catch((error) => {
    console.error('Could not save notifications:', error.name)
  })
}

async function deliver(events) {
  const batch = []
  async function flush() {
    if (!batch.length) return
    await Notification.bulkWrite(batch.splice(0), { ordered: false })
  }
  function queue(user, { kind, target, productName, staff = false, key = '' }) {
    const event = [kind, target, key].join(':')
    batch.push({ updateOne: {
      filter: { user, event },
      update: { $setOnInsert: { user, event, kind, target, productName, staff, read: false, createdAt: new Date() } },
      upsert: true,
    } })
  }

  const staffEvents = events.filter((event) => event.staff)
  const restocks = new Map()
  for (const event of events) {
    if (event.user) queue(event.user, event)
    if (event.kind === 'back_in_stock') restocks.set(String(event.target), event)
  }
  if (staffEvents.length) {
    const admins = await User.find({ role: 'admin' }).select('_id').lean()
    for (const admin of admins) {
      for (const event of staffEvents) queue(admin._id, event)
      if (batch.length >= 100) await flush()
    }
  }
  await flush()

  // A restocked item may have many followers. Limit memory and query watchers once per batch.
  if (!restocks.size) return
  const followers = Wishlist.find({ stockAlerts: { $in: [...restocks.keys()] } })
    .select('user stockAlerts').lean().cursor({ batchSize: 100 })
  for await (const follower of followers) {
    for (const id of follower.stockAlerts) {
      const event = restocks.get(String(id))
      if (event) queue(follower.user, event)
    }
    if (batch.length >= 100) await flush()
  }
  await flush()
}

// Use the product version so a later sell-out or restock is a new event.
export function stockEvents(product, previousStock) {
  if (product.archived) return []
  const { stock } = product
  const item = { target: product._id, productName: product.name, key: product.__v ?? 0 }
  const events = []
  if (stock === 0 && previousStock !== 0) {
    events.push({ ...item, kind: 'sold_out', staff: true })
  } else if (stock > 0 && stock <= restockStockLimit && (previousStock == null || previousStock > restockStockLimit)) {
    events.push({ ...item, kind: 'low_stock', staff: true })
  }
  if (stock > 0 && previousStock === 0) events.push({ ...item, kind: 'back_in_stock' })
  return events
}
