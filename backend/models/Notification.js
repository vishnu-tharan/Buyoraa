import mongoose from 'mongoose'

export const retentionSeconds = 30 * 24 * 60 * 60

const notificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  staff: { type: Boolean, required: true },
  event: { type: String, required: true },
  kind: { type: String, required: true },
  target: { type: mongoose.Schema.Types.ObjectId, required: true },
  productName: { type: String, maxlength: 150 },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now, expires: retentionSeconds },
}, { versionKey: false })

notificationSchema.index({ user: 1, event: 1 }, { unique: true })
notificationSchema.index({ user: 1, _id: -1 })
notificationSchema.index({ user: 1, read: 1, _id: -1 })

export default mongoose.model('Notification', notificationSchema)
