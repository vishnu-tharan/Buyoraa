const interval = 60_000
const idleAfter = 2 * interval

export function unreadChanged(previous, current) {
  return previous != null && current != null &&
    (previous.count !== current.count || previous.newestUnreadId !== current.newestUnreadId)
}

// Only the focused, visible tab checks for updates. No requests while idle or offline.
export function startNotificationPolling(refresh) {
  let lastActivity = Date.now()
  let lastCheck = -Infinity
  function check() {
    const now = Date.now()
    if (document.visibilityState !== 'visible' || !document.hasFocus() || !navigator.onLine
      || now - lastActivity >= idleAfter || now - lastCheck < interval) return
    lastCheck = now
    refresh()
  }
  function activity() {
    const now = Date.now()
    const resumed = now - lastActivity >= idleAfter
    lastActivity = now
    if (resumed) check()
  }
  function resume() {
    lastActivity = Date.now()
    check()
  }
  const actions = ['pointerdown', 'keydown', 'scroll', 'touchstart']
  const options = { passive: true, capture: true }
  for (const event of actions) window.addEventListener(event, activity, options)
  window.addEventListener('focus', resume)
  window.addEventListener('online', check)
  document.addEventListener('visibilitychange', resume)
  const timer = window.setInterval(check, interval)
  check()
  return () => {
    window.clearInterval(timer)
    for (const event of actions) window.removeEventListener(event, activity, options)
    window.removeEventListener('focus', resume)
    window.removeEventListener('online', check)
    document.removeEventListener('visibilitychange', resume)
  }
}
