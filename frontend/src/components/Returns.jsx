import { Bell, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { api, errorMessage, useApi } from '../api.js'
import { formatPrice } from './ProductGrid.jsx'

export const returnLabels = {
  pending: 'Return requested',
  approved: 'Return approved',
  rejected: 'Return rejected',
  received: 'Return received',
}
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'Asia/Colombo' })

export function ReturnBadge({ status }) {
  if (!status) return null
  return <span className="order-status-badge" data-status={status}>{returnLabels[status]}</span>
}

export function ReturnUpdates() {
  const { data, previousData, retry } = useApi('/orders/return-updates')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { pathname } = useLocation()

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') retry()
    }, 60000)
    window.addEventListener('focus', retry)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', retry)
    }
  }, [retry])

  async function dismiss(order) {
    setBusy(true)
    setError('')
    try {
      await api.delete(`/orders/${order._id}/return-updates/${order.returnUpdate._id}`)
      retry()
    } catch {
      setError('Could not dismiss this update. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const updates = (data ?? previousData)?.orders
  if (!updates?.length) return null
  return (
    <aside aria-label="Return updates" className="return-alert mb-4" role="status">
      <Bell size={18} aria-hidden="true" />
      <div className="grid flex-1 gap-2">
        {updates.map((order) => {
          const path = `/orders/${order._id}`
          const kind = order.returnUpdate.kind
          const number = '#' + order._id.slice(-8).toUpperCase()
          return (
            <div className="flex flex-wrap items-center justify-between gap-2" key={order._id}>
              <Link className="text-link" to={path} reloadDocument={pathname === path}>
                {kind === 'refund' ? 'Refund recorded' : returnLabels[kind]} · View order {number}
              </Link>
              <button type="button" className="text-sm underline" disabled={busy}
                aria-label={`Dismiss update for order ${number}`} onClick={() => dismiss(order)}>Dismiss</button>
            </div>
          )
        })}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </aside>
  )
}

function ReturnForm({ orderId, reasons, admin, onSaved }) {
  const [choice, setChoice] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    const message = new FormData(event.currentTarget).get('message').trim()
    if ((admin || choice === 'Other') && !message) {
      setError(admin ? 'Write a message for the customer.' : 'Describe the reason for your return.')
      return
    }
    if (admin && !window.confirm(`${choice === 'approved' ? 'Approve' : 'Reject'} this return and share your message with the customer?`)) return
    setSaving(true)
    setError('')
    try {
      const path = `/orders/${orderId}/return-request`
      if (admin) await api.patch('/admin' + path, { status: choice, message })
      else await api.post(path, { reason: choice, details: message })
      onSaved()
    } catch (failure) {
      if (failure.response?.status === 409) onSaved()
      else setError(errorMessage(failure, 'Could not verify the return. Check this order before trying again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="account-form return-form" onSubmit={submit}>
      <label>
        {admin ? 'Decision' : 'Return reason'}
        <select className="checkout-select" required disabled={saving} value={choice} onChange={(event) => setChoice(event.target.value)}>
          <option value="" disabled>{admin ? 'Choose a decision' : 'Select a reason'}</option>
          {admin ? (
            <>
              <option value="approved">Approve return</option>
              <option value="rejected">Reject return</option>
            </>
          ) : reasons.map((reason) => <option key={reason}>{reason}</option>)}
        </select>
      </label>
      <label>
        {admin ? 'Message to customer' : choice === 'Other' ? 'Details' : 'Details (optional)'}
        <textarea name="message" required={admin || choice === 'Other'} rows={3} maxLength={500} disabled={saving}
          placeholder={admin ? (choice === 'approved' ? 'Explain where and how to return the items.' : 'Explain the decision and any next steps.') : 'Tell us what happened.'} />
      </label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <button className="button button-red justify-self-start" disabled={saving} type="submit">
        {saving ? 'Saving…' : admin ? 'Save decision' : 'Submit return request'}
      </button>
    </form>
  )
}

function RefundHistory({ order }) {
  const refunds = order.refunds ?? []
  const total = refunds.reduce((sum, entry) => sum + entry.amount, 0)
  return (
    <div className="return-history">
      <h3 className="font-bold">{!total ? 'No refund recorded yet' : total === order.totalAmount ? 'Fully refunded' : 'Partially refunded'}</h3>
      <p>Refunded {formatPrice(total)} of {formatPrice(order.totalAmount)} paid</p>
      {refunds.length > 0 && (
        <ul className="order-lines" aria-label="Refund history">
          {refunds.toReversed().map(({ refundedOn, amount }, index) => (
            <li key={index}><time dateTime={refundedOn}>{date.format(new Date(refundedOn))}</time><strong>{formatPrice(amount)}</strong></li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function Returns({ order, reasons, admin = false, onSaved }) {
  const entry = order.returnRequest
  const received = order.orderStatus === 'returned'
  const canRequest = order.orderStatus === 'delivered' && order.paymentMethod === 'cash_on_delivery' && reasons?.length
  if (!entry && (admin || order.paymentStatus !== 'paid' || (!received && !canRequest))) return null

  return (
    <section className="checkout-panel return-panel" aria-label="Returns and refunds">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2"><RotateCcw size={19} aria-hidden="true" />{admin ? 'Return request' : 'Returns and refunds'}</h2>
        <ReturnBadge status={entry?.status} />
      </div>
      {!entry && !received && (
        <details>
          <summary className="text-link cursor-pointer">Request a return</summary>
          <p className="mt-3 text-sm">This request covers all items in the order. You can submit one request. Wait for approval before sending items back.</p>
          <ReturnForm orderId={order._id} reasons={reasons} onSaved={onSaved} />
        </details>
      )}
      {entry && (
        <>
          <div>
            <p className="text-sm text-stone-600">Requested {date.format(new Date(entry.requestedAt))}</p>
            <strong>{entry.reason}</strong>
            {entry.details && <p className="whitespace-pre-wrap wrap-anywhere">{entry.details}</p>}
          </div>
          {entry.status === 'pending' && (admin
            ? <ReturnForm orderId={order._id} admin onSaved={onSaved} />
            : <p role="status">Your request is waiting for review. Keep the items until you receive instructions.</p>)}
          {entry.reviewedAt && (
            <div className="return-reply">
              <p className="text-sm text-stone-600">
                {entry.status === 'rejected' ? 'Rejected' : 'Approved'} {date.format(new Date(entry.reviewedAt))}
                {admin && entry.reviewedBy && ` by ${entry.reviewedBy.name}`}
              </p>
              <p className="whitespace-pre-wrap wrap-anywhere">{entry.message}</p>
            </div>
          )}
          {entry.status === 'approved' && <p>{admin
            ? 'After receiving all items, mark the order Returned and choose whether to restock them.'
            : 'Follow the instructions above. The store will confirm when it receives your items.'}</p>}
          {entry.receivedAt && <p>Items received {date.format(new Date(entry.receivedAt))}</p>}
        </>
      )}
      {!admin && received && <RefundHistory order={order} />}
    </section>
  )
}
