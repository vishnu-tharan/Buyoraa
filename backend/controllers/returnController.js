import mongoose from 'mongoose'
import Order, { returnReasons } from '../models/Order.js'
import { notify } from '../utils/notifications.js'

// A return covers the whole order. Only receipt changes fulfillment or stock.
const eligible = { orderStatus: 'delivered', paymentStatus: 'paid', paymentMethod: 'cash_on_delivery' }

export function customerOrder(order) {
  const { returnRequest, refunds, ...visible } = order
  if (returnRequest) {
    const { status, reason, details, requestedAt, reviewedAt, message, receivedAt } = returnRequest
    visible.returnRequest = { status, reason, details, requestedAt, reviewedAt, message, receivedAt }
  }
  if (order.orderStatus === 'returned' && order.paymentStatus === 'paid') {
    visible.refunds = (refunds ?? []).map(({ amount, refundedOn }) => ({ amount, refundedOn }))
  }
  return visible
}

export async function requestReturn(request, response) {
  const { id } = request.params
  if (!mongoose.isObjectIdOrHexString(id)) return response.status(400).json({ message: 'Enter a valid order ID.' })
  const { reason, details = '' } = request.body ?? {}
  if (!returnReasons.includes(reason) || typeof details !== 'string' || details.trim().length > 500
    || (reason === 'Other' && !details.trim())) {
    return response.status(400).json({ message: 'Select a reason and describe other issues in up to 500 characters.' })
  }

  const owner = { _id: id, user: request.user.id }
  const entry = { status: 'pending', reason, details: details.trim(), requestedAt: new Date() }
  // Conditional writes prevent duplicate requests and preserve legacy payment dates based on updatedAt.
  const result = await Order.updateOne({ ...owner, ...eligible, returnRequest: null },
    { $set: { returnRequest: entry } }, { runValidators: true, timestamps: false })
  if (result.matchedCount) {
    notify([{ staff: true, kind: 'return_requested', target: id }])
    return response.sendStatus(201)
  }
  const order = await Order.findOne(owner).select('returnRequest').lean()
  if (!order) return response.status(404).json({ message: 'Order not found.' })
  if (order.returnRequest?.reason === reason && order.returnRequest.details === entry.details) return response.sendStatus(200)
  return response.status(409).json({ message: order.returnRequest
    ? 'A return has already been requested for this order.'
    : 'Only paid, delivered Cash on Delivery orders can be returned.' })
}

export async function reviewReturn(request, response) {
  const { status, message } = request.body ?? {}
  if (!['approved', 'rejected'].includes(status) || typeof message !== 'string' || !message.trim() || message.trim().length > 500) {
    return response.status(400).json({ message: 'Choose a decision and write a message for the customer in up to 500 characters.' })
  }
  const now = new Date()
  const result = await Order.findOneAndUpdate({
    _id: request.params.id, ...eligible, 'returnRequest.status': 'pending',
  }, { $set: {
    'returnRequest.status': status,
    'returnRequest.message': message.trim(),
    'returnRequest.reviewedAt': now,
    'returnRequest.reviewedBy': { user: request.user.id, name: request.user.name },
    returnUpdate: { kind: status, at: now },
  } }, { runValidators: true, timestamps: false }).select('user').lean()
  if (result) {
    notify([{ user: result.user, kind: 'return_' + status, target: result._id }])
    return response.sendStatus(204)
  }
  if (!(await Order.exists({ _id: request.params.id }))) return response.status(404).json({ message: 'Order not found.' })
  response.status(409).json({ message: 'This order has no pending return request. Check the current decision.' })
}

export async function returnUpdates(request, response) {
  const orders = await Order.find({ user: request.user.id, 'returnUpdate.at': { $exists: true } })
    .select('_id returnUpdate').sort({ 'returnUpdate.at': -1, _id: -1 }).limit(5).lean()
  response.json({ orders })
}

export async function dismissReturnUpdate(request, response) {
  const { id, updateId } = request.params
  if (![id, updateId].every((value) => mongoose.isObjectIdOrHexString(value))) {
    return response.status(400).json({ message: 'Enter a valid order and notification ID.' })
  }
  // A stale tab must never dismiss a newer decision or refund.
  await Order.updateOne({ _id: id, user: request.user.id, 'returnUpdate._id': updateId },
    { $unset: { returnUpdate: 1 } }, { timestamps: false })
  response.sendStatus(204)
}
