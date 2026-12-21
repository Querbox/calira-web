import { Capacitor } from '@capacitor/core'

/**
 * Fetch current weather from Open-Meteo (free, no API key).
 * Returns { temperature, pressure, weatherCode, humidity, windSpeed, timestamp }
 * or null on failure. Uses the Geolocation API for lat/lon.
 */

const CACHE_KEY = 'calira:weather:cache'
const CACHE_TTL = 20 * 60 * 1000 // 20 min
const LOCATION_CACHE_KEY = 'calira:location:approx:v1'
const LOCATION_CACHE_TTL = 30 * 24 * 60 * 60 * 1000 // 30 days
let nativeLocationRequest = null
let nativeLocationCache = null
let browserLocationRequest = null

export async function fetchWeather() {
  // Check cache first
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null')
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) return cached
  } catch { /* Weather caching is optional. */ }

  const pos = await getPosition().catch(() => null)
  if (!pos) return null

  try {
    const { latitude, longitude } = pos.coords
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,pressure_msl,weather_code,wind_speed_10m&hourly=pressure_msl&timezone=auto&forecast_days=1&past_days=1`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = await res.json()
    const c = data.current

    // Compute pressure change over last 3h from hourly data
    const hourly = data.hourly
    let pressureChange3h = null
    if (hourly?.pressure_msl && hourly?.time) {
      const now = new Date()
      const nowIdx = findClosestIdx(hourly.time, now)
      const ago3h = new Date(now.getTime() - 3 * 3600 * 1000)
      const ago3hIdx = findClosestIdx(hourly.time, ago3h)
      if (nowIdx >= 0 && ago3hIdx >= 0) {
        pressureChange3h = Math.round((hourly.pressure_msl[nowIdx] - hourly.pressure_msl[ago3hIdx]) * 10) / 10
      }
    }

    const result = {
      temperature: c.temperature_2m,
      pressure: c.pressure_msl,
      pressureChange3h,
      humidity: c.relative_humidity_2m,
      windSpeed: c.wind_speed_10m,
      weatherCode: c.weather_code,
      weatherLabel: weatherCodeToLabel(c.weather_code),
      timestamp: Date.now(),
      lat: latitude,
      lon: longitude,
    }
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(result)) } catch { /* Continue without a cache. */ }
    return result
  } catch {
    return null
  }
}

function getPosition() {
  if (Capacitor.isNativePlatform()) {
    return getNativePosition()
  }
  if (browserLocationRequest) return browserLocationRequest
  browserLocationRequest = getBrowserPosition()
  return browserLocationRequest.finally(() => { browserLocationRequest = null })
}

async function getBrowserPosition() {
  const saved = readSavedLocation()
  let permission = 'unknown'
  try {
    if (navigator.permissions?.query) {
      permission = (await navigator.permissions.query({ name: 'geolocation' })).state
    }
  } catch { /* Some browsers do not expose geolocation permission state. */ }

  if (permission === 'denied') {
    clearSavedLocation()
    throw new Error('location permission denied')
  }

  // Browsers can forget a one-time grant after the app closes. Reuse the
  // locally stored approximate position instead of prompting on every launch.
  if (saved && Date.now() - saved.savedAt < LOCATION_CACHE_TTL && permission !== 'granted') {
    return positionFromSaved(saved)
  }
  if (saved && Date.now() - saved.savedAt < 24 * 60 * 60 * 1000) {
    return positionFromSaved(saved)
  }
  if (!navigator.geolocation) throw new Error('no geolocation')

  const position = await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 10 * 60 * 1000,
    })
  })
  saveApproximateLocation(position)
  const savedPosition = readSavedLocation()
  return savedPosition ? positionFromSaved(savedPosition) : position
}

function readSavedLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCATION_CACHE_KEY) || 'null')
    if (Number.isFinite(saved?.latitude) && Number.isFinite(saved?.longitude) && Number.isFinite(saved?.savedAt)) return saved
  } catch { /* Location cache is optional. */ }
  return null
}

function positionFromSaved(saved) {
  return { coords: { latitude: saved.latitude, longitude: saved.longitude, accuracy: 1500 }, timestamp: saved.savedAt }
}

function saveApproximateLocation(position) {
  try {
    localStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify({
      // Two decimal places are enough for regional weather and avoid retaining
      // a precise device location in the app's local storage.
      latitude: Math.round(position.coords.latitude * 100) / 100,
      longitude: Math.round(position.coords.longitude * 100) / 100,
      savedAt: Date.now(),
    }))
  } catch { /* Continue with the current location if storage is unavailable. */ }
}

export function hasSavedLocation() {
  return !!readSavedLocation()
}

export function clearSavedLocation() {
  try { localStorage.removeItem(LOCATION_CACHE_KEY) } catch { /* Storage may be disabled. */ }
  try {
    const keys = Object.keys(sessionStorage).filter((key) => key.startsWith('calira:weather:'))
    keys.forEach((key) => sessionStorage.removeItem(key))
  } catch { /* Weather cache is optional. */ }
  nativeLocationCache = null
}

async function getNativePosition() {
  const { Geolocation } = await import('@capacitor/geolocation')
  if (nativeLocationCache && Date.now() - nativeLocationCache.timestamp < 10 * 60 * 1000) {
    return nativeLocationCache.position
  }
  if (nativeLocationRequest) return nativeLocationRequest

  nativeLocationRequest = (async () => {
    const current = await Geolocation.checkPermissions()
    if (current.location === 'denied') throw new Error('location permission denied')
    if (current.location !== 'granted') {
      const requested = await Geolocation.requestPermissions({ permissions: ['location'] })
      if (requested.location !== 'granted') throw new Error('location permission denied')
    }
    const position = await Geolocation.getCurrentPosition({
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 10 * 60 * 1000,
    })
    nativeLocationCache = { position, timestamp: Date.now() }
    return position
  })()
  try {
    return await nativeLocationRequest
  } finally {
    nativeLocationRequest = null
  }
}

function findClosestIdx(times, target) {
  const t = target.getTime()
  let best = -1, bestDiff = Infinity
  for (let i = 0; i < times.length; i++) {
    const diff = Math.abs(new Date(times[i]).getTime() - t)
    if (diff < bestDiff) { bestDiff = diff; best = i }
  }
  return best
}

function weatherCodeToLabel(code) {
  if (code === 0) return 'Klar'
  if (code <= 3) return 'Bewölkt'
  if (code <= 49) return 'Nebel'
  if (code <= 59) return 'Nieselregen'
  if (code <= 69) return 'Regen'
  if (code <= 79) return 'Schnee'
  if (code <= 82) return 'Regenschauer'
  if (code <= 86) return 'Schneeschauer'
  if (code >= 95) return 'Gewitter'
  return 'Unbekannt'
}

/**
 * Fetch a full day of hourly pressure (and weather codes) for the given dateKey.
 * Returns { hours: 0..23, pressure: number[24], weatherCode: number[24] } or null.
 * Cached per dateKey in sessionStorage for 30 min.
 */
const DAY_CACHE_PREFIX = 'calira:weather:day:'
const DAY_TTL = 30 * 60 * 1000

export async function fetchDayPressure(dateKey) {
  const cacheKey = DAY_CACHE_PREFIX + dateKey
  try {
    const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null')
    if (cached && Date.now() - cached.cachedAt < DAY_TTL) return cached
  } catch { /* Weather caching is optional. */ }

  const pos = await getPosition().catch(() => null)
  if (!pos) return null

  try {
    const { latitude, longitude } = pos.coords
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&hourly=pressure_msl,weather_code&timezone=auto&start_date=${dateKey}&end_date=${dateKey}`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = await res.json()
    const h = data.hourly
    if (!h?.time || !h?.pressure_msl) return null

    const pressure = new Array(24).fill(null)
    const weatherCode = new Array(24).fill(null)
    for (let i = 0; i < h.time.length; i++) {
      const hour = new Date(h.time[i]).getHours()
      if (hour >= 0 && hour < 24) {
        pressure[hour] = h.pressure_msl[i]
        weatherCode[hour] = h.weather_code?.[i] ?? null
      }
    }
    // fill leading/trailing nulls by nearest neighbor
    fillNearest(pressure)
    const result = { dateKey, pressure, weatherCode, cachedAt: Date.now() }
    try { sessionStorage.setItem(cacheKey, JSON.stringify(result)) } catch { /* Continue without a cache. */ }
    return result
  } catch {
    return null
  }
}

function fillNearest(arr) {
  let first = arr.findIndex((v) => v != null)
  if (first < 0) return
  for (let i = 0; i < first; i++) arr[i] = arr[first]
  let last = first
  for (let i = first + 1; i < arr.length; i++) {
    if (arr[i] != null) last = i
    else arr[i] = arr[last]
  }
}

/**
 * Classify pressure change as a migraine-relevant signal.
 */
export function pressureSignal(change3h) {
  if (change3h == null) return null
  const abs = Math.abs(change3h)
  if (abs < 2) return { level: 'stable', label: 'stabil', icon: '→' }
  if (change3h > 0) {
    return abs >= 5
      ? { level: 'rise-strong', label: 'starker Anstieg', icon: '↑↑' }
      : { level: 'rise', label: 'Anstieg', icon: '↑' }
  }
  return abs >= 5
    ? { level: 'drop-strong', label: 'starker Abfall', icon: '↓↓' }
    : { level: 'drop', label: 'Abfall', icon: '↓' }
}
