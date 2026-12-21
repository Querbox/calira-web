import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { dayKeyOf, todayKey } from './storage'
import { computeHourlyRisk, combineWithWeather } from './prediction'
import { TIME_SLOTS } from './pain'

const PREFS_KEY = 'calira:notify:prefs'
const STATE_KEY = 'calira:notify:state'
const NATIVE_SLOT_ID_BASE = 60000
const NATIVE_SLOT_DAYS = 20
let nativePermission = null
let nativeSyncQueue = Promise.resolve()

export const DEFAULT_PREFS = {
  enabled: false,
  slotReminders: true,
  pressureAlert: true,
  riskAlert: true,
  flareNudge: true,
  quietStart: 22, // hour (0–23)
  quietEnd: 7,
  slotTimes: { morning: 8, midday: 13, evening: 20 }, // hour-of-day
}

export function getPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    return { ...DEFAULT_PREFS, ...raw, slotTimes: { ...DEFAULT_PREFS.slotTimes, ...(raw.slotTimes || {}) } }
  } catch {
    return DEFAULT_PREFS
  }
}

export function setPrefs(patch) {
  const next = { ...getPrefs(), ...patch }
  localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  return next
}

function getState() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}') } catch { return {} }
}
function setState(patch) {
  const next = { ...getState(), ...patch }
  localStorage.setItem(STATE_KEY, JSON.stringify(next))
}

export function permissionStatus() {
  if (Capacitor.isNativePlatform()) {
    if (nativePermission) return nativePermission
    try { return localStorage.getItem('calira:notify:permission') || 'default' } catch { return 'default' }
  }
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission // 'granted' | 'denied' | 'default'
}

/** True when the app runs as an installed PWA (home-screen icon, no browser chrome). */
export function isStandalone() {
  if (Capacitor.isNativePlatform()) return true
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  if (window.navigator.standalone === true) return true // iOS Safari
  return false
}

/** Returns true if the device is iOS (iPhone/iPad). */
export function isIOS() {
  if (typeof window === 'undefined') return false
  return /iPad|iPhone|iPod/.test(window.navigator.userAgent) && !window.MSStream
}

export async function requestPermission() {
  if (Capacitor.isNativePlatform()) {
    try {
      const current = await LocalNotifications.checkPermissions()
      const result = current.display === 'prompt' || current.display === 'prompt-with-rationale'
        ? await LocalNotifications.requestPermissions()
        : current
      nativePermission = result.display
      try { localStorage.setItem('calira:notify:permission', result.display) } catch { /* In-memory permission state is enough for this session. */ }
      return result.display
    } catch {
      nativePermission = 'denied'
      return 'denied'
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported'
  try {
    const res = await Notification.requestPermission()
    return res
  } catch {
    return 'denied'
  }
}

export async function refreshPermissionStatus() {
  if (!Capacitor.isNativePlatform()) return permissionStatus()
  try {
    const result = await LocalNotifications.checkPermissions()
    nativePermission = result.display
    try { localStorage.setItem('calira:notify:permission', result.display) } catch { /* Keep the native result in memory. */ }
    return result.display
  } catch {
    nativePermission = 'denied'
    return 'denied'
  }
}

function nativeNotificationId(tag) {
  let hash = 0
  for (let i = 0; i < tag.length; i++) hash = (hash * 31 + tag.charCodeAt(i)) | 0
  return 900000 + (Math.abs(hash) % 90000)
}

async function cancelNativeIds(ids) {
  if (!ids.length) return
  await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) })
}

/** Schedule daily check-in reminders on iOS so they work while Calira is closed. */
async function applyNativeNotificationSchedule(data, prefs) {
  const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }))
  const currentSlotIds = pending.notifications
    .map((item) => item.id)
    .filter((id) => id >= NATIVE_SLOT_ID_BASE && id < NATIVE_SLOT_ID_BASE + NATIVE_SLOT_DAYS * 3)
  await cancelNativeIds(currentSlotIds).catch(() => {})

  if (!prefs.enabled || !prefs.slotReminders || permissionStatus() !== 'granted') return 0

  const slots = ['morning', 'midday', 'evening']
  const labels = { morning: 'Morgens', midday: 'Mittags', evening: 'Abends' }
  const notifications = []
  const now = new Date()
  for (let dayOffset = 0; dayOffset < NATIVE_SLOT_DAYS; dayOffset++) {
    for (let slotIndex = 0; slotIndex < slots.length; slotIndex++) {
      const slot = slots[slotIndex]
      const hour = prefs.slotTimes[slot] ?? DEFAULT_PREFS.slotTimes[slot]
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, 0, 0, 0)
      if (at <= now || inQuietHours(at, prefs)) continue
      const key = dayKeyOf(at.getTime())
      const done = data.checkIns.some((item) => dayKeyOf(item.timestamp) === key && item.timeSlot === slot)
      if (done) continue
      notifications.push({
        id: NATIVE_SLOT_ID_BASE + dayOffset * slots.length + slotIndex,
        title: `Calira · ${labels[slot]}`,
        body: 'Kurzer Moment für dich — wie fühlst du dich gerade?',
        schedule: { at },
        extra: { slot, date: key },
      })
    }
  }
  if (!notifications.length) return 0
  const result = await LocalNotifications.schedule({ notifications })
  return result.notifications.length
}

export function syncNativeNotifications(data, prefs = getPrefs()) {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(0)
  const dataSnapshot = data
  const prefsSnapshot = { ...prefs, slotTimes: { ...prefs.slotTimes } }
  nativeSyncQueue = nativeSyncQueue
    .catch(() => {})
    .then(() => applyNativeNotificationSchedule(dataSnapshot, prefsSnapshot))
  return nativeSyncQueue
}

async function showSystemNotification(title, body, tag, data = {}) {
  if (permissionStatus() !== 'granted') return false
  if (Capacitor.isNativePlatform()) {
    try {
      const id = nativeNotificationId(tag)
      await cancelNativeIds([id]).catch(() => {})
      await LocalNotifications.schedule({
        notifications: [{ id, title, body, schedule: { at: new Date(Date.now() + 1000) }, extra: data }],
      })
      return true
    } catch {
      return false
    }
  }
  const opts = {
    body,
    tag,
    renotify: true,
    icon: `${import.meta.env.BASE_URL}icon-192.png`,
    badge: `${import.meta.env.BASE_URL}icon-192.png`,
    data: { url: import.meta.env.BASE_URL, ...data },
  }
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null
    if (reg?.showNotification) {
      await reg.showNotification(title, opts)
    } else {
      new Notification(title, opts)
    }
    return true
  } catch {
    return false
  }
}

function inQuietHours(now, prefs) {
  const h = now.getHours()
  const { quietStart, quietEnd } = prefs
  if (quietStart === quietEnd) return false
  if (quietStart < quietEnd) return h >= quietStart && h < quietEnd
  // wraps midnight
  return h >= quietStart || h < quietEnd
}

function pressureDeltaNext3h(pressureSeries, hour) {
  if (!Array.isArray(pressureSeries)) return null
  const target = Math.min(23, hour + 3)
  const a = pressureSeries[hour]
  const b = pressureSeries[target]
  if (a == null || b == null) return null
  return Math.round((b - a) * 10) / 10
}

/** True if `hour` lies inside the slot's natural window (handles midnight wrap). */
function hourInSlotWindow(slot, hour) {
  const def = TIME_SLOTS.find((s) => s.id === slot)
  if (!def) return false
  if (def.from < def.to) return hour >= def.from && hour < def.to
  // evening wraps: from=18, to=5 → 18..23 OR 0..4
  return hour >= def.from || hour < def.to
}

/**
 * Build the list of notification events that *would* fire right now.
 * Pure function — caller is responsible for dedup + actual dispatch.
 */
export function evaluateTriggers({ data, dayPressure, now = new Date() }) {
  const prefs = getPrefs()
  if (!prefs.enabled) return []
  if (inQuietHours(now, prefs)) return []
  if (permissionStatus() !== 'granted') return []

  const events = []
  const key = todayKey(now)
  const hour = now.getHours()

  // ── 1. Slot reminders ────────────────────────────────────────
  // Fire any time we're past the target hour AND still within the slot
  // window, as long as no check-in exists for the slot. Cooldown +
  // day-bound key prevent re-firing the same reminder more than once.
  if (prefs.slotReminders) {
    const slotCheckIns = data.checkIns.filter((c) => dayKeyOf(c.timestamp) === key)
    const slotLabels = { morning: 'Morgens', midday: 'Mittags', evening: 'Abends' }
    for (const slot of ['morning', 'midday', 'evening']) {
      const target = prefs.slotTimes[slot] ?? DEFAULT_PREFS.slotTimes[slot]
      if (!hourInSlotWindow(slot, hour)) continue
      if (hour < target) continue
      const done = slotCheckIns.some((c) => c.timeSlot === slot)
      if (done) continue
      events.push({
        key: `slot:${slot}:${key}`,
        title: `${slotLabels[slot]} · Check-in`,
        body: 'Kurzer Moment für dich — wie fühlst du dich gerade?',
        cooldown: 6 * 3600 * 1000,
      })
    }
  }

  // ── 2. Pressure drop alert ───────────────────────────────────
  if (prefs.pressureAlert && dayPressure?.pressure) {
    const delta = pressureDeltaNext3h(dayPressure.pressure, hour)
    if (delta != null && delta <= -3) {
      events.push({
        key: `pressure:${key}:${hour}`,
        title: 'Luftdruck fällt',
        body: `${Math.abs(delta)} hPa in den nächsten 3 h — gönn dir Pausen und trink genug.`,
        cooldown: 4 * 3600 * 1000,
      })
    }
  }

  // ── 3. Risk peak in next hour ────────────────────────────────
  if (prefs.riskAlert) {
    const base = computeHourlyRisk(data.checkIns, key, now)
    const combined = Array.isArray(base)
      ? combineWithWeather(base, dayPressure?.pressure)
      : (dayPressure?.pressure ? combineWithWeather(null, dayPressure.pressure) : null)
    if (Array.isArray(combined)) {
      const nextHour = Math.min(23, hour + 1)
      const risk = combined[nextHour]
      if (risk != null && risk >= 65) {
        events.push({
          key: `risk:${key}:${nextHour}`,
          title: 'Persönlicher Verlaufshinweis',
          body: `Dein persönlicher Verlaufshinweis liegt gegen ${String(nextHour).padStart(2, '0')}:00 höher als üblich. Vielleicht tut dir eine kurze Pause gut.`,
          cooldown: 2 * 3600 * 1000,
        })
      }
    }
  }

  // ── 4. Active flare nudge ────────────────────────────────────
  if (prefs.flareNudge) {
    const active = data.flares.find((f) => !f.endTime)
    if (active) {
      const minutesSinceStart = (now.getTime() - active.startTime) / 60000
      if (minutesSinceStart >= 90) {
        events.push({
          key: `flare:${active.id}`,
          title: 'Schub läuft seit über 90 min',
          body: 'Aktualisiere kurz die Intensität — oder beende den Schub, wenn er abklingt.',
          cooldown: 90 * 60 * 1000,
        })
      }
    }
  }

  return events
}

export async function dispatch(events) {
  if (!events.length) return 0
  const state = getState()
  const fired = state.fired || {}
  let dispatched = 0
  const nowTs = Date.now()
  for (const e of events) {
    const last = fired[e.key]
    if (last && nowTs - last < (e.cooldown ?? 3600000)) continue
    const ok = await showSystemNotification(e.title, e.body, e.key)
    if (ok) {
      fired[e.key] = nowTs
      dispatched++
    }
  }
  // Garbage-collect entries older than 36 h to keep storage small
  for (const k of Object.keys(fired)) {
    if (nowTs - fired[k] > 36 * 3600 * 1000) delete fired[k]
  }
  setState({ fired })
  return dispatched
}

/** Convenience: fire a one-off test notification (for the Settings test button). */
export async function fireTest() {
  return showSystemNotification(
    'Calira · Test',
    'Benachrichtigungen sind aktiv. So sehen sie aus.',
    'test',
  )
}

/**
 * Diagnose the notification system. Returns a list of per-category status
 * objects so the user can see WHY nothing fires (waiting for what).
 */
export function diagnose({ data, dayPressure, now = new Date(), prefs: suppliedPrefs, permission: suppliedPermission }) {
  const prefs = suppliedPrefs || getPrefs()
  const perm = suppliedPermission || permissionStatus()
  const quiet = inQuietHours(now, prefs)
  const state = getState()
  const fired = state.fired || {}
  const key = todayKey(now)
  const hour = now.getHours()

  const rows = []

  // System-level
  rows.push({
    id: 'system',
    label: 'System',
    armed: perm === 'granted' && prefs.enabled && !quiet,
    detail:
      perm === 'unsupported' ? 'Browser unterstützt keine Benachrichtigungen' :
      perm === 'denied' ? 'Berechtigung im Browser blockiert' :
      perm !== 'granted' ? 'Berechtigung noch nicht erteilt' :
      !prefs.enabled ? 'in Einstellungen nicht aktiviert' :
      quiet ? `Ruhezeit (${String(prefs.quietStart).padStart(2,'0')}–${String(prefs.quietEnd).padStart(2,'0')})` :
      'aktiv',
  })

  // Slot reminders — show each slot
  if (prefs.slotReminders) {
    const slotCheckIns = data.checkIns.filter((c) => dayKeyOf(c.timestamp) === key)
    const slotLabels = { morning: 'Morgens', midday: 'Mittags', evening: 'Abends' }
    for (const slot of ['morning', 'midday', 'evening']) {
      const target = prefs.slotTimes[slot] ?? DEFAULT_PREFS.slotTimes[slot]
      const inWindow = hourInSlotWindow(slot, hour)
      const past = hour >= target && inWindow
      const done = slotCheckIns.some((c) => c.timeSlot === slot)
      const lastFired = fired[`slot:${slot}:${key}`]
      const detail =
        done ? 'erledigt — kein Hinweis nötig' :
        !inWindow ? `wartet auf Slot-Fenster (${target}:00 Uhr)` :
        !past ? `Hinweis ab ${target}:00 Uhr` :
        lastFired ? `bereits gesendet ${new Date(lastFired).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` :
        'feuert beim nächsten Tick (innerhalb 60 s)'
      rows.push({
        id: `slot-${slot}`,
        label: `Check-in ${slotLabels[slot]}`,
        armed: !done && past && !lastFired,
        detail,
      })
    }
  }

  // Pressure
  if (prefs.pressureAlert) {
    const series = dayPressure?.pressure
    let detail = 'wartet auf Wetterdaten (Standortfreigabe nötig)'
    let armed = false
    if (Array.isArray(series)) {
      const delta = pressureDeltaNext3h(series, hour)
      if (delta == null) detail = 'Wetterdaten unvollständig'
      else if (delta > -3) detail = `aktueller Trend: ${delta > 0 ? '+' : ''}${delta} hPa in 3 h (Schwelle ≤ −3)`
      else {
        const last = fired[`pressure:${key}:${hour}`]
        if (last) {
          detail = `bereits gesendet ${new Date(last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
        } else {
          detail = `Druckabfall ${delta} hPa erkannt — feuert beim nächsten Tick`
          armed = true
        }
      }
    }
    rows.push({ id: 'pressure', label: 'Luftdruck-Warnung', armed, detail })
  }

  // Risk
  if (prefs.riskAlert) {
    let detail
    let armed = false
    const base = computeHourlyRisk(data.checkIns, key, now)
    const series = dayPressure?.pressure
    const combined = Array.isArray(base)
      ? combineWithWeather(base, series)
      : (series ? combineWithWeather(null, series) : null)
    if (!Array.isArray(combined)) {
      detail = base?.insufficient
        ? `noch ${base.needed - base.daysTracked} Tracking-Tage bis Prognose`
        : 'Verlaufshinweis nicht verfügbar'
    } else {
      const nextHour = Math.min(23, hour + 1)
      const risk = combined[nextHour]
      if (risk == null) detail = 'Risiko-Kurve hat keinen Wert'
      else if (risk < 65) detail = `nächste Stunde: persönlicher Hinweis unter der Benachrichtigungsschwelle`
      else {
        const last = fired[`risk:${key}:${nextHour}`]
        if (last) detail = `bereits gesendet ${new Date(last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
        else { detail = `persönlicher Verlaufshinweis gegen ${nextHour}:00 — feuert beim nächsten Tick`; armed = true }
      }
    }
    rows.push({ id: 'risk', label: 'Verlaufshinweis', armed, detail })
  }

  // Flare
  if (prefs.flareNudge) {
    const active = data.flares.find((f) => !f.endTime)
    let detail = 'kein laufender Schub'
    let armed = false
    if (active) {
      const mins = Math.round((now.getTime() - active.startTime) / 60000)
      if (mins < 90) detail = `läuft seit ${mins} min (Hinweis nach 90 min)`
      else {
        const last = fired[`flare:${active.id}`]
        if (last && now.getTime() - last < 90 * 60 * 1000) {
          detail = `bereits gesendet ${new Date(last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
        } else { detail = `läuft seit ${mins} min — feuert beim nächsten Tick`; armed = true }
      }
    }
    rows.push({ id: 'flare', label: 'Schub-Nudge', armed, detail })
  }

  return rows
}

/** Force-evaluate triggers now and dispatch any armed ones. */
export async function triggerNow(args) {
  const events = evaluateTriggers(args)
  return dispatch(events)
}
