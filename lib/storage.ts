'use client'

import { useEffect, useState } from 'react'

/**
 * IMPORTANT: this reads localStorage safely. It never runs on the server,
 * and never runs during the client's first render either — only after
 * mount, inside useEffect. That first-render-must-match-server rule is
 * what the earlier version of this app violated (a `useState(read(...))`
 * initializer that behaved differently on server vs. client), which is
 * what caused the hydration error. Don't reintroduce that pattern.
 */
export function useLocalState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw) setValue(JSON.parse(raw) as T)
    } catch {
      // ignore malformed storage
    }
    setHydrated(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!hydrated) return
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // storage full or unavailable — fail silently in this prototype
    }
  }, [key, value, hydrated])

  return [value, setValue, hydrated] as const
}

export function initials(name: string) {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || '—'
  )
}

/**
 * Current time as text, ALWAYS 12-hour ("3:08 PM").
 *
 * This used to call toLocaleTimeString([]) with no locale, so it followed the
 * device's language settings: a phone set to a 24-hour locale saved "15:08"
 * while other devices saved "3:08 PM". The text is stored with the entry, so
 * both formats ended up mixed together in the same report.
 */
export function nowTime() {
  return formatClockLabel(new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }))
}

/**
 * Normalizes any clock time(s) inside a string to 12-hour "h:mm AM/PM".
 *   "15:08"                -> "3:08 PM"
 *   "3:08 PM"              -> "3:08 PM"
 *   "16:05 – 17:05"        -> "4:05 PM – 5:05 PM"
 *   "4:05 PM – 5:05 PM"    -> unchanged
 * Safe to call on old and new data, so existing entries that were saved in
 * 24-hour format display correctly without touching the database.
 */
export function formatClockLabel(value?: string | null) {
  if (!value) return ''
  return value
    .replace(/[\u202f\u00a0]/g, ' ') // some browsers put a narrow no-break space before AM/PM
    .replace(/\b(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AaPp])\.?[Mm]\.?)?/g, (match, h: string, m: string, p?: string) => {
      const hour = Number(h)
      if (p) return `${hour}:${m} ${p.toUpperCase()}M`
      if (hour > 23) return match
      const suffix = hour >= 12 ? 'PM' : 'AM'
      const displayHour = ((hour + 11) % 12) + 1
      return `${displayHour}:${m} ${suffix}`
    })
}

export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function generateTempPin() {
  return String(Math.floor(1000 + Math.random() * 9000))
}