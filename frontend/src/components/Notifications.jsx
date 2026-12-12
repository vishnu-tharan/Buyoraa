import { Bell, Check, CheckCheck, Package, RefreshCw, RotateCcw, ShoppingBag, Truck } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Link, NavLink } from 'react-router'
import { api, errorMessage, useApi } from '../api.js'
import { useAuth } from '../AuthContext.jsx'
import { startNotificationPolling, unreadChanged } from '../notificationPolling.js'
import { Loading, PageMessage } from './Feedback.jsx'

const Inbox = createContext(null)
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' })
const types = {
  placed: ['Order placed', ShoppingBag],
  confirmed: ['Order confirmed', Check],
  shipped: ['Order shipped', Truck],
  delivered: ['Order delivered', Package],
  delivery_failed: ['Delivery failed', Truck],
  cancelled: ['Order cancelled', ShoppingBag],
  returned: ['Return received', RotateCcw],
  return_approved: ['Return approved', RotateCcw],
  return_rejected: ['Return rejected', RotateCcw],
  refund: ['Refund recorded', RotateCcw],
  back_in_stock: ['Back in stock', Package],
  new_order: ['New order', ShoppingBag],
  customer_cancelled: ['Customer cancelled an order', ShoppingBag],
  return_requested: ['New return request', RotateCcw],
  low_stock: ['Low stock', Package],
  sold_out: ['Sold out', Package],
}

export function NotificationProvider({ children }) {
  const { user } = useAuth()
  return user ? <SignedInInbox key={user.id}>{children}</SignedInInbox> : children
}

function SignedInInbox({ children }) {
  const [summary, setSummary] = useState(null)
  const active = useRef(null)
  const refresh = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    try {
      const { data } = await api.get('/notifications/unread', { signal: controller.signal })
      if (!controller.signal.aborted) {
        setSummary((current) => current && !unreadChanged(current, data) ? current : data)
        return data
      }
    } catch {
      // Preserve the last count during a network interruption. History has its own retry action.
    }
  }, [])
  useEffect(() => {
    const stop = startNotificationPolling(refresh)
    return () => {
      stop()
      active.current?.abort()
    }
  }, [refresh])

  return <Inbox.Provider value={{ summary, refresh }}>{children}</Inbox.Provider>
}

export function NotificationBell({ admin = false }) {
  const inbox = useContext(Inbox)
  if (!inbox) return null
  const count = inbox.summary?.count
  const unread = count >= 100 ? '99+' : count
  return (
    <NavLink to={admin ? '/admin/notifications' : '/notifications'} className="account-link notification-bell"
      title="Notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <Bell size={19} aria-hidden="true" />
      {!!unread && <span aria-hidden="true">{unread}</span>}
    </NavLink>
  )
}

function NotificationItem({ item, onRead, busy }) {
  const [label, Icon] = types[item.kind] ?? ['Update', Bell]
  const subject = item.productName || `Order #${item.target.slice(-8).toUpperCase()}`
  const path = (item.staff ? '/admin' : '') + (item.productName ? '/products/' : '/orders/') + item.target
  return (
    <li className="notification-row" data-unread={!item.read}>
      <Link to={path} onClick={() => { if (!item.read && !busy) onRead(item._id) }}>
        <span className="notification-icon"><Icon size={20} aria-hidden="true" /></span>
        <span className="grid min-w-0 gap-1">
          <strong>{label}{!item.read && <span className="notification-new">Unread</span>}</strong>
          <span className="wrap-anywhere">{subject}</span>
          <time dateTime={item.createdAt}>{item.staff && 'Admin · '}{date.format(new Date(item.createdAt))}</time>
        </span>
      </Link>
      {!item.read && (
        <button className="text-link" type="button" disabled={busy} onClick={() => onRead(item._id)}
          aria-label={`Mark ${label} for ${subject} as read`}><Check size={16} aria-hidden="true" />Mark as read</button>
      )}
    </li>
  )
}

export function Notifications() {
  const { summary, refresh } = useContext(Inbox)
  const [pages, setPages] = useState([])
  const before = pages.at(-1)
  const { data, previousData, error, loading, retry } = useApi('/notifications' + (before ? '?before=' + before : ''))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const previousSummary = useRef(summary)
  const page = data ?? (loading ? previousData : null)
  const items = page?.notifications ?? []

  useEffect(() => {
    if (!before && unreadChanged(previousSummary.current, summary)) retry()
    previousSummary.current = summary
  }, [before, summary, retry])

  async function reload() {
    // The effect reloads page one only when the unread summary changes.
    const updated = await refresh()
    if (before || !unreadChanged(summary, updated)) retry()
  }

  async function markRead(id) {
    setNotice(null)
    setBusy(true)
    try {
      if (id) await api.patch(`/notifications/${id}/read`)
      else await api.patch('/notifications/read-all', { through: items[0]._id })
      setNotice({ message: id ? 'Notification marked as read.' : 'Notifications marked as read.' })
      await reload()
    } catch (failure) {
      setNotice({ error: true, message: errorMessage(failure, 'Could not update notifications. Please try again.') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="notifications">
      <div className="page-heading">
        <h1>Notifications</h1>
        <p className="text-sm text-stone-600">Updates from the last 30 days · Sri Lanka time</p>
      </div>
      <div className="notification-actions">
        <button className="button button-outline" type="button" disabled={busy || loading}
          onClick={() => { setNotice(null); reload() }}><RefreshCw size={16} aria-hidden="true" />Refresh</button>
        {!before && items.length > 0 && (
          <button className="button button-red" type="button" onClick={() => markRead()}
            disabled={busy || loading || (!summary?.count && !items.some((item) => !item.read))}>
            <CheckCheck size={17} aria-hidden="true" />Mark all as read
          </button>
        )}
      </div>
      {notice && <p className={notice.error ? 'form-error' : 'text-sm'} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
      {loading && !page && <Loading label="Loading notifications…" />}
      {error && <PageMessage error onRetry={retry}>Could not load notifications.</PageMessage>}
      {page && !items.length && <PageMessage>{before ? 'No older updates.' : 'No notifications yet.'}</PageMessage>}
      {items.length > 0 && (
        <ul className="notification-list">
          {items.map((item) => <NotificationItem key={item._id} item={item} busy={busy} onRead={markRead} />)}
        </ul>
      )}
      {(before || page?.hasMore) && (
        <nav aria-label="Notification pages" className="notification-actions">
          <button type="button" className="text-link" disabled={!before || loading || busy}
            onClick={() => { setNotice(null); setPages(pages.slice(0, -1)) }}>Newer</button>
          <span>Page {pages.length + 1}</span>
          <button type="button" className="text-link" disabled={!page?.hasMore || loading || busy}
            onClick={() => { setNotice(null); setPages([...pages, items.at(-1)._id]) }}>Older</button>
        </nav>
      )}
    </section>
  )
}
