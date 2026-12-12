import { Router } from 'express'
import { cancelOrder, checkoutAttempt, listOrders, orderDetails, placeOrder, updateDelivery } from '../controllers/orderController.js'
import { requireUser } from '../middleware/auth.js'
import { dismissReturnUpdate, requestReturn, returnUpdates } from '../controllers/returnController.js'

const router = Router()

router.use(requireUser)
router.get('/', listOrders)
router.post('/', placeOrder)
router.get('/checkout/:checkoutKey', checkoutAttempt)
router.get('/return-updates', returnUpdates)
router.delete('/:id/return-updates/:updateId', dismissReturnUpdate)
router.post('/:id/return-request', requestReturn)
router.get('/:id', orderDetails)
router.patch('/:id/cancel', cancelOrder)
router.patch('/:id/delivery', updateDelivery)

export default router
