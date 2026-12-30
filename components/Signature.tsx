'use client'

/**
 * Put this file next to Nurse.tsx / Supervisor.tsx (components folder).
 *
 * A drawn signature is stored as a tiny JSON string: {"w":600,"h":200,"d":"M12 40L14 43..."}
 * where "d" is an SVG path. That is a few KB (not an image file), stays sharp at any
 * size, and can be drawn directly in the app and inside the PDFs.
 */

import { useEffect, useRef, useState } from 'react'
import type { ParentException, ParentRelationship, Shift } from '@/lib/types'

const PAD_W = 600
const PAD_H = 200
const MIN_INK = 60 // ignore accidental taps / tiny scribbles

export const PARENT_RELATIONSHIP_LABELS: Record<ParentRelationship, string> = {
  parent: 'Parent',
  guardian: 'Legal guardian',
}

export const PARENT_EXCEPTION_LABELS: Record<ParentException, string> = {
  not_home: 'Parent or guardian was not home',
  declined: 'Parent or guardian declined to sign',
  other: 'Other reason',
}

// 450 -> "7h 30m", 480 -> "8h", 45 -> "45m"
export function fmtMinutes(total: number) {
  const h = Math.floor(total / 60)
  const m = total % 60
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`
}

/**
 * What the supervisor needs to look at on a shift:
 *  - exception:   the nurse submitted without a parent signature (reason stored on the shift)
 *  - hoursDiffer: the parent signed for one number of hours, but the shift's hours were changed later
 * Shifts from before the feature (no signature, no reason) are never flagged.
 */
export function getParentFlags(shift: Shift) {
  const exception = shift.parentSignature ? undefined : shift.parentException
  const hoursDiffer =
    !!shift.parentSignature && shift.workedMinutes != null && shift.parentSignature.signedMinutes !== shift.workedMinutes
  return { exception, hoursDiffer, flagged: !!exception || hoursDiffer }
}

export type SignatureDrawing = { w: number; h: number; d: string }

export function parseDrawing(raw?: string | null): SignatureDrawing | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    if (typeof value?.d === 'string' && value.d && Number(value.w) > 0 && Number(value.h) > 0) {
      return { w: Number(value.w), h: Number(value.h), d: value.d }
    }
  } catch {
    // not a valid drawing
  }
  return null
}

/** Shows a saved signature. */
export function SignatureImage({ drawing, height = 80, color = '#17343b' }: { drawing?: string | null; height?: number; color?: string }) {
  const parsed = parseDrawing(drawing)
  if (!parsed) return null
  return (
    <svg
      viewBox={`0 0 ${parsed.w} ${parsed.h}`}
      role="img"
      aria-label="Signature"
      style={{ height, width: 'auto', maxWidth: '100%', display: 'block' }}
    >
      <path d={parsed.d} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/* ---------------------------------------------------------------------- */

type Point = [number, number]

function strokesToPath(strokes: Point[][]) {
  return strokes
    .map((stroke) => {
      if (stroke.length === 1) return `M${stroke[0][0]} ${stroke[0][1]}L${stroke[0][0] + 0.1} ${stroke[0][1]}`
      return 'M' + stroke.map((p) => `${p[0]} ${p[1]}`).join('L')
    })
    .join('')
}

function inkLength(strokes: Point[][]) {
  let total = 0
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) total += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1])
  }
  return total
}

/**
 * Draw-with-finger signature box. Calls onChange(json) once the person lifts their
 * finger with a real signature on the pad, and onChange(null) when it is empty/cleared.
 */
export function SignaturePad({ onChange }: { onChange: (drawing: string | null) => void }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [strokes, setStrokes] = useState<Point[][]>([])
  const [isDrawing, setIsDrawing] = useState(false)

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  // Report the result whenever drawing pauses (finger lifted) or the pad is cleared
  useEffect(() => {
    if (isDrawing) return
    if (inkLength(strokes) < MIN_INK) onChangeRef.current(null)
    else onChangeRef.current(JSON.stringify({ w: PAD_W, h: PAD_H, d: strokesToPath(strokes) }))
  }, [strokes, isDrawing])

  function pointFrom(event: React.PointerEvent<SVGSVGElement>): Point {
    const rect = svgRef.current!.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * PAD_W
    const y = ((event.clientY - rect.top) / rect.height) * PAD_H
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
  }

  function handleDown(event: React.PointerEvent<SVGSVGElement>) {
    event.preventDefault()
    svgRef.current?.setPointerCapture(event.pointerId)
    const point = pointFrom(event)
    setIsDrawing(true)
    setStrokes((current) => [...current, [point]])
  }

  function handleMove(event: React.PointerEvent<SVGSVGElement>) {
    if (!isDrawing) return
    const point = pointFrom(event)
    setStrokes((current) => {
      const last = current[current.length - 1]
      if (!last) return current
      const [lastX, lastY] = last[last.length - 1]
      if (Math.hypot(point[0] - lastX, point[1] - lastY) < 1.5) return current // skip near-duplicate points
      return [...current.slice(0, -1), [...last, point]]
    })
  }

  function handleUp() {
    setIsDrawing(false)
  }

  const empty = strokes.length === 0

  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${PAD_W} ${PAD_H}`}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        role="img"
        aria-label="Signature box: draw your signature here"
        style={{
          width: '100%',
          height: 'auto',
          aspectRatio: `${PAD_W} / ${PAD_H}`,
          background: '#ffffff',
          border: '1.5px solid var(--border)',
          borderRadius: 12,
          touchAction: 'none',
          userSelect: 'none',
          cursor: 'crosshair',
          display: 'block',
        }}
      >
        <line x1="24" y1="156" x2={PAD_W - 24} y2="156" stroke="#d9e6e6" strokeWidth="2" />
        {empty && (
          <text x={PAD_W / 2} y="100" textAnchor="middle" fill="#a9bcbf" fontSize="26" fontFamily="sans-serif">
            Sign here
          </text>
        )}
        <path d={strokesToPath(strokes)} fill="none" stroke="#17343b" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <button type="button" className="text-button" disabled={empty} onClick={() => setStrokes([])}>
          Clear
        </button>
      </div>
    </div>
  )
}