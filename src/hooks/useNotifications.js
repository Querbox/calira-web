import { useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import { evaluateTriggers, dispatch, getPrefs, permissionStatus, refreshPermissionStatus, syncNativeNotifications } from '../lib/notify'
import { fetchDayPressure } from '../lib/weather'
import { todayKey } from '../lib/storage'

const TICK_MS = 60 * 1000

/**
 * Foreground notification scheduler. Ticks every minute while the tab is open.
 * Re-evaluates triggers based on the latest data and today's hourly pressure.
 */
export function useNotifications(data) {
  const dataRef = useRef(data)
  const pressureRef = useRef(null)
  const lastPressureKeyRef = useRef(null)

  useEffect(() => {
    dataRef.current = data
  }, [data])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined
    let cancelled = false
    async function sync() {
      await refreshPermissionStatus()
      if (!cancelled) await syncNativeNotifications(dataRef.current)
    }
    function onVisible() {
      if (document.visibilityState === 'visible') sync()
    }
    sync()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [data])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined
    let cancelled = false
    async function tickNative() {
      await refreshPermissionStatus()
      const prefs = getPrefs()
      if (!prefs.enabled || permissionStatus() !== 'granted') return
      const key = todayKey()
      if (lastPressureKeyRef.current !== key || !pressureRef.current) {
        pressureRef.current = await fetchDayPressure(key).catch(() => null)
        lastPressureKeyRef.current = key
      }
      if (cancelled) return
      const events = evaluateTriggers({ data: dataRef.current, dayPressure: pressureRef.current })
        .filter((event) => !event.key.startsWith('slot:'))
      if (events.length) await dispatch(events)
    }
    function onVisible() {
      if (document.visibilityState === 'visible') tickNative()
    }
    tickNative()
    const id = setInterval(tickNative, TICK_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return undefined
    let cancelled = false

    async function refreshPressure() {
      const key = todayKey()
      if (lastPressureKeyRef.current === key && pressureRef.current) return
      const p = await fetchDayPressure(key).catch(() => null)
      if (cancelled) return
      pressureRef.current = p
      lastPressureKeyRef.current = key
    }

    async function tick() {
      const prefs = getPrefs()
      if (!prefs.enabled || permissionStatus() !== 'granted') return
      await refreshPressure()
      const events = evaluateTriggers({
        data: dataRef.current,
        dayPressure: pressureRef.current,
      })
      if (events.length) await dispatch(events)
    }

    tick()
    const id = setInterval(tick, TICK_MS)

    // Also re-tick on visibility change (returning to the tab is a good moment to nudge)
    function onVisible() { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
}
