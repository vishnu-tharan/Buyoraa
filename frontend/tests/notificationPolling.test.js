import assert from 'node:assert/strict'
import test from 'node:test'
import { startNotificationPolling, unreadChanged } from '../src/notificationPolling.js'

test('an unchanged 99+ badge still signals new alerts without refreshing on identical polls', () => {
  const capped = { count: 100, newestUnreadId: 'a' }
  assert.equal(unreadChanged(null, capped), false)
  assert.equal(unreadChanged(capped, { ...capped }), false)
  assert.equal(unreadChanged(capped, { count: 100, newestUnreadId: 'b' }), true)
  assert.equal(unreadChanged(capped, { count: 99, newestUnreadId: 'a' }), true)
  assert.equal(unreadChanged(capped, { count: 0, newestUnreadId: null }), true)
})

test('only the active storefront polls and listeners stop at sign-out', (t) => {
  let now = 0
  let tick
  let checks = 0
  let focused = true
  const originalOnline = Object.getOwnPropertyDescriptor(navigator, 'onLine')
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval(fn, period) {
      assert.equal(period, 60000)
      tick = fn
      return 1
    },
    clearInterval(id) {
      assert.equal(id, 1)
      tick = null
    },
  })
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => focused })
  Object.defineProperty(navigator, 'onLine', { value: true, writable: true, configurable: true })
  t.mock.method(Date, 'now', () => now)
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    if (originalOnline) Object.defineProperty(navigator, 'onLine', originalOnline)
    else delete navigator.onLine
  })
  const stop = startNotificationPolling(() => { checks++ })
  assert.equal(checks, 1)
  window.dispatchEvent(new Event('focus'))
  assert.equal(checks, 1)
  now += 60000
  tick()
  assert.equal(checks, 2)
  now += 60000
  tick()
  assert.equal(checks, 2, 'idle for two minutes')
  window.dispatchEvent(new Event('keydown'))
  assert.equal(checks, 3)
  document.visibilityState = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  now += 60000
  tick()
  assert.equal(checks, 3)
  focused = false
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  tick()
  assert.equal(checks, 3)
  focused = true
  navigator.onLine = false
  window.dispatchEvent(new Event('focus'))
  assert.equal(checks, 3)
  navigator.onLine = true
  window.dispatchEvent(new Event('online'))
  assert.equal(checks, 4)
  stop()
  now += 120000
  window.dispatchEvent(new Event('focus'))
  window.dispatchEvent(new Event('keydown'))
  assert.equal(checks, 4)
  assert.equal(tick, null)
})
