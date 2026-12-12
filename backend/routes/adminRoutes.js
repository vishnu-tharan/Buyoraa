import { Router } from 'express'
import mongoose from 'mongoose'
import {
  adminDeliveryEstimate, adminDiscounts, adminOverview, adminSalesReport, adminUsers, createDiscount, disableDiscount, updateDeliveryEstimate,
} from '../controllers/adminController.js'
import {
  adminProduct, adminProducts, adminStockHistory, deleteCategory, deleteProduct, restoreProduct, saveCategory, saveProduct,
} from '../controllers/adminCatalogController.js'
import {
  addOrderNote, adminOrder, adminOrders, confirmOrders, exportAdminOrders, recordRefund, updateOrderStatus,
} from '../controllers/adminOrdersController.js'
import { requireAdmin, requireUser } from '../middleware/auth.js'
import { reviewReturn } from '../controllers/returnController.js'

const router = Router()

router.use(requireUser, requireAdmin)
router.param('id', (request, response, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) return response.status(400).json({ message: 'Enter a valid ID.' })
  next()
})

router.get('/overview', adminOverview)
router.get('/sales-report', adminSalesReport)
router.get('/delivery-estimate', adminDeliveryEstimate)
router.put('/delivery-estimate', updateDeliveryEstimate)
router.get('/discounts', adminDiscounts)
router.post('/discounts', createDiscount)
router.patch('/discounts/:id/disable', disableDiscount)
router.get('/users', adminUsers)
router.get('/products', adminProducts)
router.get('/products/:id', adminProduct)
router.get('/products/:id/stock-history', adminStockHistory)
router.post('/products', saveProduct)
router.put('/products/:id', saveProduct)
router.patch('/products/:id/restore', restoreProduct)
router.delete('/products/:id', deleteProduct)
router.post('/categories', saveCategory)
router.put('/categories/:id', saveCategory)
router.delete('/categories/:id', deleteCategory)
router.get('/orders', adminOrders)
router.get('/orders/export', exportAdminOrders)
router.post('/orders/confirm', confirmOrders)
router.get('/orders/:id', adminOrder)
router.patch('/orders/:id/status', updateOrderStatus)
router.patch('/orders/:id/return-request', reviewReturn)
router.post('/orders/:id/notes', addOrderNote)
router.post('/orders/:id/refunds', recordRefund)

export default router
