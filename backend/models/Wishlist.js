import mongoose from 'mongoose'

const wishlistSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    products: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
    stockAlerts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
  },
  { timestamps: true },
)

wishlistSchema.index({ stockAlerts: 1 })

export default mongoose.model('Wishlist', wishlistSchema)
