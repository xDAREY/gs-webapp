/**
 * PDF export for shift reports.
 *
 * Put this file at:  lib/pdf/reports.tsx   (imported as '@/lib/pdf/reports')
 * Install once:      pnpm add @react-pdf/renderer jszip
 *
 * Generates real PDF files in the browser. The build* functions return the
 * finished file (it is NOT downloaded automatically) so the app can show a
 * preview first and let the user decide to download.
 */
import {
  Circle,
  Document,
  Font,
  G,
  Image,
  Line,
  Page,
  Path,
  Polyline,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  pdf,
} from '@react-pdf/renderer'
import JSZip from 'jszip'
import type { Entry, Patient, Shift } from '@/lib/types'
import { formatClockLabel, initials } from '@/lib/storage'
import { PARENT_EXCEPTION_LABELS, PARENT_RELATIONSHIP_LABELS, fmtMinutes, getParentFlags, parseDrawing } from '@/components/Signature'

export const CLINIC_NAME = 'Golden Serenity Home Care'
const CLINIC_LOGO = '/android-chrome-192x192.png'

/**
 * Sensitive fields that stay visible in the app but are LEFT OUT of every
 * exported PDF. Flip any of these to true/false.
 */
const HIDE_ON_EXPORT = {
  dob: true,
  medicaidNumber: true,
  diagnosis: false,
}

const CONFIDENTIAL_NOTE = `${CLINIC_NAME} · Confidential: contains protected health information (PHI). Intended only for authorized personnel. Do not copy, share or distribute without permission.`

// Never split words with hyphens
Font.registerHyphenationCallback((word: string) => [word])

export type PdfExportResult = {
  blob: Blob
  filename: string
  kind: 'pdf' | 'zip'
  files: string[]
}

/* ---------------------------------------------------------------------- */
/* Helpers                                                                */
/* ---------------------------------------------------------------------- */

const NAVY = '#17343b'
const PRIMARY = '#087f7b'
const MUTED = '#6d8588'
const BORDER = '#d9e6e6'
const SOFT = '#eaf1f1'
const TEAL_SOFT = '#dff2ef'
const RED = '#b9433e'
const RED_DARK = '#8e3935'
const RED_SOFT = '#fbe8e6'
const RED_BORDER = '#efc4c0'
const AMBER = '#997126'
const AMBER_SOFT = '#fbf0d9'
const GREEN = '#267349'
const GREEN_ICON = '#3b8d5e'
const GREEN_SOFT = '#e1f2e8'
const GREEN_BORDER = '#b9dec5'

const cleanName = (value: string) => value.replace(/[\\/:*?"<>|]/g, '').trim()

/**
 * The built-in PDF fonts (Helvetica / Times) only contain Western-European
 * characters. Text pasted from other places (PDF ligatures like "ﬂ", emoji,
 * special dashes, letters with dots under them) can break PDF creation, so
 * every piece of user text goes through here first:
 *   "ﬂoor" -> "floor",  "Ọlá" -> "Ola",  emoji / unsupported symbols -> removed
 */
const WIN_ANSI_EXTRAS = new Set(Array.from('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'))
function pdfSafe(value?: string | null) {
  if (!value) return ''
  const out: string[] = []
  for (const ch of Array.from(value.normalize('NFKC'))) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\n') out.push('\n')
    else if (ch === '\t' || code === 0xa0) out.push(' ')
    else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff) || WIN_ANSI_EXTRAS.has(ch)) out.push(ch)
    else {
      // try dropping the accent: "ọ" -> "o"; anything else (emoji, symbols) is removed
      const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      if (base && base !== ch && /^[\x20-\x7e\xa1-\xff]+$/.test(base)) out.push(base)
    }
  }
  return out.join('')
}

// e.g. "Dec 11 2026"
function formatFileDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).replace(',', '')
}

function formatLongDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

// e.g. "Dec 13, 2026, 11:24 PM" (always US format + 12-hour clock, whatever the device language is)
function formatDateTime(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  return `${date}, ${formatClockLabel(time)}`
}

function byStart(a: Shift, b: Shift) {
  return new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
}

function rangeLabelFor(shifts: Shift[]) {
  const first = formatFileDate(shifts[0].startedAt)
  const last = formatFileDate(shifts[shifts.length - 1].startedAt)
  return first === last ? first : `${first} to ${last}`
}

function logoUrl() {
  return typeof window !== 'undefined' ? `${window.location.origin}${CLINIC_LOGO}` : CLINIC_LOGO
}

function entryTitle(entry: Entry) {
  return entry.kind === 'medication'
    ? `${entry.drug} · ${entry.medStatus}`
    : entry.kind === 'incident'
      ? 'Seizure incident'
      : entry.kind === 'task'
        ? 'Tasks completed'
        : entry.kind === 'vitals'
          ? 'Vitals recorded'
          : entry.kind === 'temperature'
            ? 'Temperature recorded'
            : 'Hourly note'
}

function entryIcon(entry: Entry): IconName {
  return entry.kind === 'incident'
    ? 'alert'
    : entry.kind === 'medication'
      ? 'pill'
      : entry.kind === 'task'
        ? 'task'
        : entry.kind === 'vitals'
          ? 'activity'
          : entry.kind === 'temperature'
            ? 'thermo'
            : 'file'
}

function entryStamp(entry: Entry) {
  const dateLabel = new Date(entry.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  // Old entries may have been saved in 24-hour format ("15:08"); always print 12-hour
  return `${dateLabel} · ${formatClockLabel(entry.timeframe || entry.time)}`
}

/* ---------------------------------------------------------------------- */
/* Styles                                                                 */
/* (every text style sets its own lineHeight so large text never overlaps) */
/* ---------------------------------------------------------------------- */

const s = StyleSheet.create({
  page: { paddingTop: 42, paddingBottom: 70, paddingHorizontal: 42, fontFamily: 'Helvetica', fontSize: 10, color: NAVY },
  runningHead: { position: 'absolute', top: 18, left: 42, right: 42, fontSize: 8, lineHeight: 1.2, color: MUTED },
  footerRule: { position: 'absolute', left: 42, right: 42, bottom: 54, borderTopWidth: 1, borderTopColor: BORDER, borderTopStyle: 'solid' },
  footerNote: { position: 'absolute', left: 42, right: 42, bottom: 32, fontSize: 7.5, lineHeight: 1.35, color: MUTED, textAlign: 'center' },
  footerPage: { position: 'absolute', left: 42, right: 42, bottom: 20, fontSize: 7.5, lineHeight: 1.2, color: MUTED, textAlign: 'center' },

  // letterhead
  letterhead: { flexDirection: 'row', alignItems: 'center', paddingBottom: 14, marginBottom: 20, borderBottomWidth: 3, borderBottomColor: PRIMARY, borderBottomStyle: 'solid' },
  logo: { width: 62, height: 62, marginRight: 14 },
  clinic: { fontFamily: 'Times-Bold', fontSize: 28, lineHeight: 1.15, color: NAVY },
  docTitle: { fontFamily: 'Helvetica-Bold', fontSize: 9, lineHeight: 1.2, letterSpacing: 3, color: MUTED, marginTop: 6, textTransform: 'uppercase' },

  // review header (avatar, nurse, patient, status)
  reviewHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  avatar: { width: 46, height: 46, borderRadius: 14, backgroundColor: NAVY, alignItems: 'center', justifyContent: 'center', marginRight: 13 },
  avatarText: { fontFamily: 'Helvetica-Bold', fontSize: 12, lineHeight: 1.2, color: '#ffffff' },
  reviewMid: { flex: 1 },
  eyebrow: { fontFamily: 'Helvetica-Bold', fontSize: 8, lineHeight: 1.2, letterSpacing: 1.4, color: MUTED, textTransform: 'uppercase' },
  nurseName: { fontFamily: 'Times-Roman', fontSize: 22, lineHeight: 1.2, color: NAVY, marginTop: 3 },
  patientsLine: { fontSize: 10, lineHeight: 1.4, color: MUTED, marginTop: 2 },
  badge: { fontFamily: 'Helvetica-Bold', fontSize: 8, lineHeight: 1.2, letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  badgeGreen: { backgroundColor: GREEN_SOFT, color: GREEN },
  badgeAmber: { backgroundColor: AMBER_SOFT, color: AMBER },

  // id block
  infoBox: { backgroundColor: SOFT, borderWidth: 1, borderColor: BORDER, borderStyle: 'solid', borderRadius: 10, padding: 13, marginBottom: 18 },
  infoRow: { marginBottom: 10 },
  infoLabel: { fontSize: 8, lineHeight: 1.3, color: MUTED },
  infoValue: { fontFamily: 'Helvetica-Bold', fontSize: 11, lineHeight: 1.3, color: NAVY, marginTop: 1 },
  infoSub: { fontSize: 9, lineHeight: 1.4, color: MUTED, marginTop: 2 },

  // headings + body text
  h3: { fontFamily: 'Helvetica', fontSize: 15, lineHeight: 1.25, color: NAVY, marginTop: 22, marginBottom: 7 },
  body: { fontSize: 10, lineHeight: 1.5, color: MUTED },

  // callouts
  calloutRow: { flexDirection: 'row', alignItems: 'center' },
  incident: { backgroundColor: RED_SOFT, borderWidth: 1, borderColor: RED_BORDER, borderStyle: 'solid', borderRadius: 10, padding: 12, marginBottom: 6 },
  incidentTitle: { fontFamily: 'Helvetica-Bold', fontSize: 12, lineHeight: 1.3, color: RED_DARK, marginLeft: 7 },
  incidentText: { fontSize: 10, lineHeight: 1.4, color: '#814945', marginTop: 8 },
  followUp: { backgroundColor: RED_SOFT, borderWidth: 1, borderColor: RED_BORDER, borderStyle: 'solid', borderRadius: 10, padding: 12, marginTop: 18 },
  followUpText: { fontFamily: 'Helvetica-Bold', fontSize: 10, lineHeight: 1.4, color: RED, marginLeft: 8, flex: 1 },
  approved: { backgroundColor: GREEN_SOFT, borderWidth: 1, borderColor: GREEN_BORDER, borderStyle: 'solid', borderRadius: 12, padding: 13, marginTop: 24, flexDirection: 'row', alignItems: 'center' },
  approvedTitle: { fontFamily: 'Helvetica-Bold', fontSize: 11, lineHeight: 1.3, color: GREEN },
  approvedText: { fontSize: 9, lineHeight: 1.4, color: MUTED, marginTop: 2 },

  // timeline
  tlItem: { flexDirection: 'row' },
  tlRail: { width: 14, marginRight: 10, alignItems: 'center' },
  tlLine: { position: 'absolute', top: 14, bottom: 0, left: 6, width: 1, backgroundColor: BORDER },
  tlHalo: { width: 12, height: 12, borderRadius: 6, backgroundColor: TEAL_SOFT, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  tlDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: PRIMARY },
  tlContent: { flex: 1, paddingBottom: 16 },
  entryMeta: { flexDirection: 'row', alignItems: 'center' },
  entryStamp: { fontFamily: 'Helvetica-Bold', fontSize: 8.5, lineHeight: 1.3, color: MUTED },
  attention: { fontFamily: 'Helvetica-Bold', fontSize: 7, lineHeight: 1.2, color: AMBER, backgroundColor: AMBER_SOFT, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 },
  entryTitleRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  entryTitle: { fontFamily: 'Helvetica', fontSize: 11.5, lineHeight: 1.3, color: NAVY, marginLeft: 6 },
  entryMetaLine: { fontSize: 8.5, lineHeight: 1.4, color: MUTED, marginTop: 4 },
  entryDetail: { fontSize: 9.5, lineHeight: 1.5, color: MUTED, marginTop: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  tag: { fontFamily: 'Helvetica-Bold', fontSize: 8, lineHeight: 1.2, color: PRIMARY, backgroundColor: TEAL_SOFT, borderWidth: 1, borderColor: PRIMARY, borderStyle: 'solid', borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4, marginRight: 6, marginBottom: 5 },
  noEntries: { fontSize: 10, lineHeight: 1.4, color: MUTED },

  // parent / guardian sign-off
  sigCard: { borderWidth: 1, borderColor: BORDER, borderStyle: 'solid', borderRadius: 10, padding: 14 },
  sigLine: { borderTopWidth: 1, borderTopColor: BORDER, borderTopStyle: 'solid', marginTop: 4, marginBottom: 7 },
  sigName: { fontFamily: 'Helvetica-Bold', fontSize: 11, lineHeight: 1.3, color: NAVY },
  sigMeta: { fontSize: 8.5, lineHeight: 1.4, color: MUTED, marginTop: 2 },
  sigNote: { fontSize: 8.5, lineHeight: 1.4, color: AMBER, marginTop: 8 },
  exceptionBox: { backgroundColor: AMBER_SOFT, borderWidth: 1, borderColor: '#ecd9a8', borderStyle: 'solid', borderRadius: 10, padding: 12 },
  exceptionTitle: { fontFamily: 'Helvetica-Bold', fontSize: 10, lineHeight: 1.4, color: AMBER },
  exceptionText: { fontSize: 9, lineHeight: 1.4, color: NAVY, marginTop: 3 },
})

/* ---------------------------------------------------------------------- */
/* Icons (same line icons as the app, drawn as vector shapes)             */
/* ---------------------------------------------------------------------- */

type IconName = 'file' | 'pill' | 'task' | 'activity' | 'thermo' | 'alert' | 'check'

function Icon({ name, color, size = 12 }: { name: IconName; color: string; size?: number }) {
  const p = { stroke: color, strokeWidth: 2, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'file' ? (
        <G>
          <Path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" {...p} />
          <Polyline points="14 2 14 8 20 8" {...p} />
          <Line x1="16" y1="13" x2="8" y2="13" {...p} />
          <Line x1="16" y1="17" x2="8" y2="17" {...p} />
          <Line x1="10" y1="9" x2="8" y2="9" {...p} />
        </G>
      ) : name === 'pill' ? (
        <G>
          <Path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" {...p} />
          <Line x1="8.5" y1="8.5" x2="15.5" y2="15.5" {...p} />
        </G>
      ) : name === 'task' ? (
        <G>
          <Rect x="8" y="2" width="8" height="4" rx="1" ry="1" {...p} />
          <Path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" {...p} />
          <Line x1="12" y1="11" x2="16" y2="11" {...p} />
          <Line x1="12" y1="16" x2="16" y2="16" {...p} />
          <Line x1="8" y1="11" x2="8.01" y2="11" {...p} />
          <Line x1="8" y1="16" x2="8.01" y2="16" {...p} />
        </G>
      ) : name === 'activity' ? (
        <Polyline points="22 12 18 12 15 21 9 3 6 12 2 12" {...p} />
      ) : name === 'thermo' ? (
        <Path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z" {...p} />
      ) : name === 'alert' ? (
        <G>
          <Path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" {...p} />
          <Line x1="12" y1="9" x2="12" y2="13" {...p} />
          <Line x1="12" y1="17" x2="12.01" y2="17" {...p} />
        </G>
      ) : (
        <G>
          <Circle cx="12" cy="12" r="10" {...p} />
          <Path d="m9 12 2 2 4-4" {...p} />
        </G>
      )}
    </Svg>
  )
}

/* ---------------------------------------------------------------------- */
/* Building blocks                                                        */
/* ---------------------------------------------------------------------- */

function Letterhead({ title }: { title: string }) {
  return (
    <View style={s.letterhead}>
      {/* eslint-disable-next-line jsx-a11y/alt-text */}
      <Image src={logoUrl()} style={s.logo} />
      <View>
        <Text style={s.clinic}>{CLINIC_NAME}</Text>
        <Text style={s.docTitle}>{title}</Text>
      </View>
    </View>
  )
}

/** Running header (pages after the first) + confidentiality footer + page numbers. */
function PageChrome({ patient, label }: { patient: Patient; label: string }) {
  return (
    <>
      <Text
        fixed
        style={s.runningHead}
        render={({ pageNumber }: { pageNumber: number }) => (pageNumber > 1 ? `${CLINIC_NAME} · ${pdfSafe(patient.name)} · ${label}` : '')}
      />
      <View fixed style={s.footerRule} />
      <Text fixed style={s.footerNote}>
        {CONFIDENTIAL_NOTE}
      </Text>
      <Text
        fixed
        style={s.footerPage}
        render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </>
  )
}

// Keep each entry / paragraph together on one page whenever it fits, so a paragraph is never
// cut in half across two pages. (Only something longer than a whole page is allowed to split.)
const MAX_UNSPLIT_CHARS = 1800
function entrySize(entry: Entry) {
  return (entry.detail?.length ?? 0) + (entry.tasks?.join('').length ?? 0)
}

function EntryRow({ entry, isLast }: { entry: Entry; isLast: boolean }) {
  return (
    <View style={s.tlItem} wrap={entrySize(entry) > MAX_UNSPLIT_CHARS}>
      <View style={s.tlRail}>
        {!isLast ? <View style={s.tlLine} /> : null}
        <View style={s.tlHalo}>
          <View style={s.tlDot} />
        </View>
      </View>
      <View style={s.tlContent}>
        <View style={s.entryMeta}>
          <Text style={s.entryStamp}>{pdfSafe(entryStamp(entry))}</Text>
          {entry.status === 'Needs attention' ? <Text style={s.attention}>NEEDS ATTENTION</Text> : null}
        </View>
        <View style={s.entryTitleRow}>
          <Icon name={entryIcon(entry)} color={PRIMARY} size={12} />
          <Text style={s.entryTitle}>{pdfSafe(entryTitle(entry))}</Text>
        </View>
        {entry.kind === 'medication' && (entry.route || entry.administeredAt) ? (
          <Text style={s.entryMetaLine}>
            {entry.route ? `Route: ${pdfSafe(entry.route)}` : ''}
            {entry.route && entry.administeredAt ? ' · ' : ''}
            {entry.administeredAt ? `Given at ${formatClockLabel(entry.administeredAt)}` : ''}
          </Text>
        ) : null}
        {entry.detail ? <Text style={s.entryDetail}>{pdfSafe(entry.detail)}</Text> : null}
        {entry.tasks?.length ? (
          <View style={s.tags}>
            {entry.tasks.map((task) => (
              <Text key={task} style={s.tag}>
                {pdfSafe(task)}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  )
}

function TextSection({ title, text }: { title: string; text?: string }) {
  if (!text) return null
  return (
    <View wrap={text.length > MAX_UNSPLIT_CHARS}>
      <Text style={s.h3} minPresenceAhead={40}>
        {title}
      </Text>
      <Text style={s.body}>{pdfSafe(text)}</Text>
    </View>
  )
}

/** Parent / guardian sign-off. Printed ABOVE the nurse's signature. Nothing is printed for shifts from before this feature. */
function ParentSignOff({ shift }: { shift: Shift }) {
  const sig = shift.parentSignature
  const { exception, hoursDiffer } = getParentFlags(shift)
  if (!sig && !exception) return null

  const drawing = sig ? parseDrawing(sig.drawing) : null

  return (
    <View wrap={false}>
      <Text style={s.h3} minPresenceAhead={40}>
        Parent / guardian sign-off
      </Text>
      {sig ? (
        <View style={s.sigCard}>
          {drawing ? (
            <Svg width={180} height={Math.round((180 * drawing.h) / drawing.w)} viewBox={`0 0 ${drawing.w} ${drawing.h}`}>
              <Path d={drawing.d} stroke={NAVY} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          ) : null}
          <View style={s.sigLine} />
          <Text style={s.sigName}>{pdfSafe(sig.signerName)}</Text>
          <Text style={s.sigMeta}>
            {PARENT_RELATIONSHIP_LABELS[sig.relationship] ?? ''} · Signed {formatDateTime(sig.signedAt)}
          </Text>
          <Text style={s.sigMeta}>Confirmed the nurse was present for {fmtMinutes(sig.signedMinutes)}</Text>
          {hoursDiffer && shift.workedMinutes != null ? (
            <Text style={s.sigNote}>
              Note: the hours on this report were later changed to {fmtMinutes(shift.workedMinutes)} (the parent signed for {fmtMinutes(sig.signedMinutes)}).
            </Text>
          ) : null}
        </View>
      ) : exception ? (
        <View style={s.exceptionBox}>
          <Text style={s.exceptionTitle}>Parent or guardian signature not collected</Text>
          <Text style={s.exceptionText}>
            Reason: {PARENT_EXCEPTION_LABELS[exception]}
            {shift.parentExceptionNote ? ` - ${pdfSafe(shift.parentExceptionNote)}` : ''}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

/** One complete shift report, matching the original template. */
function ShiftSection({ shift, patient }: { shift: Shift; patient: Patient }) {
  const diagnosisText = patient.diagnoses?.length
    ? patient.diagnoses.map((d) => (d.description ? `${d.name} (${d.description})` : d.name)).join('; ')
    : '—'

  return (
    <View>
      {/* Avatar, nurse, patient, status */}
      <View style={s.reviewHeader} wrap={false}>
        <View style={s.avatar}>
          <Text style={s.avatarText}>{initials(pdfSafe(shift.nurseName))}</Text>
        </View>
        <View style={s.reviewMid}>
          <Text style={s.eyebrow}>Shift report</Text>
          <Text style={s.nurseName}>{pdfSafe(shift.nurseName)}</Text>
          <Text style={s.patientsLine}>{pdfSafe(patient.name)}</Text>
        </View>
        <Text style={[s.badge, shift.status === 'approved' ? s.badgeGreen : s.badgeAmber]}>{shift.status.replace('_', ' ')}</Text>
      </View>

      {/* Identification block */}
      <View style={s.infoBox} wrap={false}>
        <View style={s.infoRow}>
          <Text style={s.infoLabel}>Shift date</Text>
          <Text style={s.infoValue}>{formatLongDate(shift.startedAt)}</Text>
        </View>
        <View style={s.infoRow}>
          <Text style={s.infoLabel}>Nurse</Text>
          <Text style={s.infoValue}>{pdfSafe(shift.nurseName)}</Text>
        </View>
        <View>
          <Text style={s.infoLabel}>Patient</Text>
          <Text style={s.infoValue}>{pdfSafe(patient.name)}</Text>
          {!HIDE_ON_EXPORT.dob || !HIDE_ON_EXPORT.medicaidNumber ? (
            <Text style={s.infoSub}>
              {!HIDE_ON_EXPORT.dob ? `DOB: ${patient.dob || '—'}` : ''}
              {!HIDE_ON_EXPORT.dob && !HIDE_ON_EXPORT.medicaidNumber ? ' · ' : ''}
              {!HIDE_ON_EXPORT.medicaidNumber ? `Medicaid #: ${patient.medicaidNumber || '—'}` : ''}
            </Text>
          ) : null}
          {!HIDE_ON_EXPORT.diagnosis ? <Text style={s.infoSub}>Diagnosis: {pdfSafe(diagnosisText)}</Text> : null}
        </View>
      </View>

      {shift.incident ? (
        <View style={s.incident} wrap={false}>
          <View style={s.calloutRow}>
            <Icon name="alert" color={RED_DARK} size={14} />
            <Text style={s.incidentTitle}>Incident flagged</Text>
          </View>
          <Text style={s.incidentText}>This shift includes an incident report and needs priority attention.</Text>
        </View>
      ) : null}

      <Text style={s.h3} minPresenceAhead={60}>
        Care timeline
      </Text>
      {shift.entries.length ? (
        shift.entries.map((entry, index) => <EntryRow key={entry.id} entry={entry} isLast={index === shift.entries.length - 1} />)
      ) : (
        <Text style={s.noEntries}>No entries recorded.</Text>
      )}

      <TextSection title="Summary of care" text={shift.summary} />
      <TextSection title="Clinical observations" text={shift.observations} />
      <TextSection title="Recommendations" text={shift.recommendations} />

      {shift.followUp ? (
        <View style={[s.followUp, s.calloutRow]} wrap={false}>
          <Icon name="alert" color={RED} size={14} />
          <Text style={s.followUpText}>Nurse flagged this shift as needing follow-up.</Text>
        </View>
      ) : null}

      <ParentSignOff shift={shift} />

      <TextSection title="Signed by" text={shift.signature} />

      {shift.status === 'approved' ? (
        <View style={s.approved} wrap={false}>
          <Icon name="check" color={GREEN_ICON} size={16} />
          <View style={{ marginLeft: 10, flex: 1 }}>
            <Text style={s.approvedTitle}>Approved</Text>
            <Text style={s.approvedText}>
              Reviewed {formatDateTime(shift.reviewedAt)} by {pdfSafe(shift.reviewedBy)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  )
}

/* ---------------------------------------------------------------------- */
/* Documents                                                              */
/* ---------------------------------------------------------------------- */

function SingleReportDoc({ shift, patient }: { shift: Shift; patient: Patient }) {
  return (
    <Document title={`${pdfSafe(patient.name)} - Shift Report - ${formatFileDate(shift.startedAt)}`} author={CLINIC_NAME}>
      <Page size="LETTER" style={s.page}>
        <PageChrome patient={patient} label="Shift Report" />
        <Letterhead title="Shift Report" />
        <ShiftSection shift={shift} patient={patient} />
      </Page>
    </Document>
  )
}

/**
 * Each shift gets its own <Page>. One giant page holding 17 reports overwhelmed the PDF
 * layout engine; separate pages keep every report small and also start each report on a
 * fresh page automatically.
 */
function CombinedReportsDoc({ patient, shifts }: { patient: Patient; shifts: Shift[] }) {
  const range = rangeLabelFor(shifts)
  return (
    <Document title={`${pdfSafe(patient.name)} - Shift Reports - ${range}`} author={CLINIC_NAME}>
      {shifts.map((shift, index) => (
        <Page key={shift.id} size="LETTER" style={s.page}>
          <PageChrome patient={patient} label="Shift Reports" />
          {index === 0 ? (
            <>
              <Letterhead title="Shift Reports" />
              <View style={s.infoBox} wrap={false}>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Patient</Text>
                  <Text style={s.infoValue}>{pdfSafe(patient.name)}</Text>
                </View>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Period covered</Text>
                  <Text style={s.infoValue}>{range}</Text>
                </View>
                <View>
                  <Text style={s.infoLabel}>Approved reports included</Text>
                  <Text style={s.infoValue}>{String(shifts.length)}</Text>
                </View>
              </View>
            </>
          ) : null}
          <ShiftSection shift={shift} patient={patient} />
        </Page>
      ))}
    </Document>
  )
}

/* ---------------------------------------------------------------------- */
/* Public API — these BUILD the file; the app shows a preview, then the   */
/* person chooses to download.                                            */
/* ---------------------------------------------------------------------- */

/** One shift -> one PDF.  "Jane Doe - Shift Report - Dec 11 2026.pdf" */
export async function buildSingleReport(shift: Shift, patient: Patient): Promise<PdfExportResult> {
  const filename = `${cleanName(patient.name)} - Shift Report - ${formatFileDate(shift.startedAt)}.pdf`
  const blob = await pdf(<SingleReportDoc shift={shift} patient={patient} />).toBlob()
  return { blob, filename, kind: 'pdf', files: [filename] }
}

/** Many shifts -> ONE PDF, each shift starting on a new page, oldest first. */
export async function buildCombinedReport(patient: Patient, shifts: Shift[]): Promise<PdfExportResult> {
  if (!shifts.length) throw new Error('No reports to export')
  const sorted = [...shifts].sort(byStart)
  const filename = `${cleanName(patient.name)} - Shift Reports - ${rangeLabelFor(sorted)}.pdf`
  const blob = await pdf(<CombinedReportsDoc patient={patient} shifts={sorted} />).toBlob()
  return { blob, filename, kind: 'pdf', files: [filename] }
}

/** Many shifts -> one PDF per shift, bundled in a single .zip file. */
export async function buildReportsZip(patient: Patient, shifts: Shift[]): Promise<PdfExportResult> {
  if (!shifts.length) throw new Error('No reports to export')
  const sorted = [...shifts].sort(byStart)
  const zip = new JSZip()
  const used = new Map<string, number>()
  const files: string[] = []

  for (const shift of sorted) {
    const base = `${cleanName(patient.name)} - Shift Report - ${formatFileDate(shift.startedAt)}`
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    const name = count === 1 ? `${base}.pdf` : `${base} (${count}).pdf`

    const blob = await pdf(<SingleReportDoc shift={shift} patient={patient} />).toBlob()
    zip.file(name, blob)
    files.push(name)
  }

  const archive = await zip.generateAsync({ type: 'blob' })
  return { blob: archive, filename: `${cleanName(patient.name)} - Shift Reports - ${rangeLabelFor(sorted)}.zip`, kind: 'zip', files }
}