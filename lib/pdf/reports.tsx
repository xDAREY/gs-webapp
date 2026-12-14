/**
 * PDF export for shift reports.
 *
 * Put this file at:  lib/pdf/reports.tsx   (imported as '@/lib/pdf/reports')
 * Install once:      npm install @react-pdf/renderer jszip
 *
 * Generates real PDF files in the browser (no print dialog), so filenames are
 * always correct, text stays selectable, and the confidentiality footer and
 * page numbers repeat on every page.
 */
import { Document, Font, Image, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import JSZip from 'jszip'
import type { Entry, Patient, Shift } from '@/lib/types'
import { formatClockLabel } from '@/lib/storage'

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

const cleanName = (value: string) => value.replace(/[\\/:*?"<>|]/g, '').trim()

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

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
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

function entryStamp(entry: Entry) {
  const dateLabel = new Date(entry.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  // Old entries may have been saved in 24-hour format ("15:08"); always print 12-hour
  return `${dateLabel} · ${formatClockLabel(entry.timeframe || entry.time)}`
}

/* ---------------------------------------------------------------------- */
/* Styles                                                                 */
/* ---------------------------------------------------------------------- */

const s = StyleSheet.create({
  page: { paddingTop: 42, paddingBottom: 66, paddingHorizontal: 42, fontFamily: 'Helvetica', fontSize: 10, color: NAVY, lineHeight: 1.4 },
  runningHead: { position: 'absolute', top: 18, left: 42, right: 42, fontSize: 8, color: MUTED },
  footer: { position: 'absolute', left: 42, right: 42, bottom: 20, borderTopWidth: 1, borderTopColor: BORDER, borderTopStyle: 'solid', paddingTop: 6 },
  footerText: { fontSize: 7.5, color: MUTED, textAlign: 'center' },

  letterhead: { flexDirection: 'row', alignItems: 'center', paddingBottom: 12, marginBottom: 18, borderBottomWidth: 3, borderBottomColor: PRIMARY, borderBottomStyle: 'solid' },
  logo: { width: 58, height: 58, borderRadius: 12, marginRight: 14 },
  clinic: { fontFamily: 'Times-Bold', fontSize: 28, color: NAVY },
  docTitle: { fontFamily: 'Helvetica-Bold', fontSize: 9, letterSpacing: 1.6, color: MUTED, marginTop: 4, textTransform: 'uppercase' },

  infoBox: { backgroundColor: SOFT, borderWidth: 1, borderColor: BORDER, borderStyle: 'solid', borderRadius: 8, padding: 12, marginBottom: 18 },
  infoRow: { marginBottom: 8 },
  infoLabel: { fontSize: 8, color: MUTED },
  infoValue: { fontFamily: 'Helvetica-Bold', fontSize: 11 },

  eyebrow: { fontFamily: 'Helvetica-Bold', fontSize: 8, letterSpacing: 1.4, color: MUTED, textTransform: 'uppercase' },
  shiftTitle: { fontFamily: 'Times-Bold', fontSize: 20, marginTop: 3, marginBottom: 2 },
  p: { fontSize: 10, color: MUTED },
  h3: { fontFamily: 'Helvetica-Bold', fontSize: 12, marginTop: 16, marginBottom: 6 },
  body: { fontSize: 10, color: NAVY },

  incident: { backgroundColor: RED_SOFT, borderWidth: 1, borderColor: RED_BORDER, borderStyle: 'solid', borderRadius: 8, padding: 10, marginTop: 12 },
  incidentTitle: { fontFamily: 'Helvetica-Bold', fontSize: 11, color: RED_DARK },
  incidentText: { fontSize: 9.5, color: RED_DARK, marginTop: 3 },

  entry: { borderLeftWidth: 2, borderLeftColor: BORDER, borderLeftStyle: 'solid', paddingLeft: 10, marginBottom: 10 },
  entryMeta: { flexDirection: 'row', alignItems: 'center' },
  entryStamp: { fontFamily: 'Helvetica-Bold', fontSize: 8.5, color: MUTED },
  attention: { fontFamily: 'Helvetica-Bold', fontSize: 7, color: AMBER, backgroundColor: AMBER_SOFT, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 },
  entryTitle: { fontFamily: 'Helvetica-Bold', fontSize: 11, marginTop: 3 },
  entryDetail: { fontSize: 9.5, color: NAVY, marginTop: 3 },
  entryMetaLine: { fontSize: 8.5, color: MUTED, marginTop: 2 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  tag: { fontFamily: 'Helvetica-Bold', fontSize: 8, color: PRIMARY, backgroundColor: TEAL_SOFT, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, marginRight: 5, marginBottom: 4 },

  followUp: { backgroundColor: RED_SOFT, borderWidth: 1, borderColor: RED_BORDER, borderStyle: 'solid', borderRadius: 8, padding: 10, marginTop: 14 },
  followUpText: { fontFamily: 'Helvetica-Bold', fontSize: 10, color: RED },
  approvedLine: { fontSize: 9, color: MUTED, marginTop: 16 },
})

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

function RunningHead({ patient, label }: { patient: Patient; label: string }) {
  return (
    <Text
      fixed
      style={s.runningHead}
      render={({ pageNumber }: { pageNumber: number }) => (pageNumber > 1 ? `${CLINIC_NAME} · ${patient.name} · ${label}` : '')}
    />
  )
}

function Footer() {
  return (
    <View fixed style={s.footer}>
      <Text style={s.footerText}>{CONFIDENTIAL_NOTE}</Text>
      <Text style={s.footerText} render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

function PatientInfo({ patient, extra = [] }: { patient: Patient; extra?: { label: string; value: string }[] }) {
  const rows: { label: string; value: string }[] = [{ label: 'Patient', value: patient.name }]
  if (!HIDE_ON_EXPORT.dob) rows.push({ label: 'Date of birth', value: patient.dob || '—' })
  if (!HIDE_ON_EXPORT.medicaidNumber) rows.push({ label: 'Medicaid #', value: patient.medicaidNumber || '—' })
  if (!HIDE_ON_EXPORT.diagnosis) {
    rows.push({
      label: 'Diagnosis',
      value: patient.diagnoses?.length ? patient.diagnoses.map((d) => (d.description ? `${d.name} (${d.description})` : d.name)).join('; ') : '—',
    })
  }
  rows.push(...extra)

  return (
    <View style={s.infoBox}>
      {rows.map((row, index) => (
        <View key={row.label} style={[s.infoRow, index === rows.length - 1 ? { marginBottom: 0 } : {}]}>
          <Text style={s.infoLabel}>{row.label}</Text>
          <Text style={s.infoValue}>{row.value}</Text>
        </View>
      ))}
    </View>
  )
}

function EntryRow({ entry }: { entry: Entry }) {
  return (
    <View style={s.entry} wrap={false}>
      <View style={s.entryMeta}>
        <Text style={s.entryStamp}>{entryStamp(entry)}</Text>
        {entry.status === 'Needs attention' ? <Text style={s.attention}>NEEDS ATTENTION</Text> : null}
      </View>
      <Text style={s.entryTitle}>{entryTitle(entry)}</Text>
      {entry.kind === 'medication' && (entry.route || entry.administeredAt) ? (
        <Text style={s.entryMetaLine}>
          {entry.route ? `Route: ${entry.route}` : ''}
          {entry.route && entry.administeredAt ? ' · ' : ''}
          {entry.administeredAt ? `Given at ${formatClockLabel(entry.administeredAt)}` : ''}
        </Text>
      ) : null}
      {entry.detail ? <Text style={s.entryDetail}>{entry.detail}</Text> : null}
      {entry.tasks?.length ? (
        <View style={s.tags}>
          {entry.tasks.map((task) => (
            <Text key={task} style={s.tag}>
              {task}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function TextSection({ title, text }: { title: string; text?: string }) {
  if (!text) return null
  return (
    <View>
      <Text style={s.h3} minPresenceAhead={40}>
        {title}
      </Text>
      <Text style={s.body}>{text}</Text>
    </View>
  )
}

function ShiftSection({ shift, breakBefore = false }: { shift: Shift; breakBefore?: boolean }) {
  return (
    <View break={breakBefore}>
      <Text style={s.eyebrow}>Shift report</Text>
      <Text style={s.shiftTitle}>{formatLongDate(shift.startedAt)}</Text>
      <Text style={s.p}>Nurse: {shift.nurseName}</Text>

      {shift.incident ? (
        <View style={s.incident} wrap={false}>
          <Text style={s.incidentTitle}>Incident flagged</Text>
          <Text style={s.incidentText}>This shift includes an incident report.</Text>
        </View>
      ) : null}

      <Text style={s.h3} minPresenceAhead={60}>
        Care timeline
      </Text>
      {shift.entries.length ? shift.entries.map((entry) => <EntryRow key={entry.id} entry={entry} />) : <Text style={s.p}>No entries recorded.</Text>}

      <TextSection title="Summary of care" text={shift.summary} />
      <TextSection title="Clinical observations" text={shift.observations} />
      <TextSection title="Recommendations" text={shift.recommendations} />

      {shift.followUp ? (
        <View style={s.followUp} wrap={false}>
          <Text style={s.followUpText}>Nurse flagged this shift as needing follow-up.</Text>
        </View>
      ) : null}

      <TextSection title="Signed by" text={shift.signature} />

      <Text style={s.approvedLine}>
        Approved {formatDateTime(shift.reviewedAt)} by {shift.reviewedBy}
      </Text>
    </View>
  )
}

/* ---------------------------------------------------------------------- */
/* Documents                                                              */
/* ---------------------------------------------------------------------- */

function SingleReportDoc({ shift, patient }: { shift: Shift; patient: Patient }) {
  return (
    <Document title={`${patient.name} - Shift Report - ${formatFileDate(shift.startedAt)}`} author={CLINIC_NAME}>
      <Page size="LETTER" style={s.page}>
        <RunningHead patient={patient} label="Shift Report" />
        <Letterhead title="Shift Report" />
        <PatientInfo patient={patient} />
        <ShiftSection shift={shift} />
        <Footer />
      </Page>
    </Document>
  )
}

function CombinedReportsDoc({ patient, shifts }: { patient: Patient; shifts: Shift[] }) {
  const range = rangeLabelFor(shifts)
  return (
    <Document title={`${patient.name} - Shift Reports - ${range}`} author={CLINIC_NAME}>
      <Page size="LETTER" style={s.page}>
        <RunningHead patient={patient} label="Shift Reports" />
        <Letterhead title="Shift Reports" />
        <PatientInfo
          patient={patient}
          extra={[
            { label: 'Period covered', value: range },
            { label: 'Approved reports included', value: String(shifts.length) },
          ]}
        />
        {shifts.map((shift, index) => (
          <ShiftSection key={shift.id} shift={shift} breakBefore={index > 0} />
        ))}
        <Footer />
      </Page>
    </Document>
  )
}

/* ---------------------------------------------------------------------- */
/* Public API                                                             */
/* ---------------------------------------------------------------------- */

/** One shift -> one PDF.  "Jane Doe - Shift Report - Dec 11 2026.pdf" */
export async function exportSingleReport(shift: Shift, patient: Patient) {
  const blob = await pdf(<SingleReportDoc shift={shift} patient={patient} />).toBlob()
  downloadBlob(blob, `${cleanName(patient.name)} - Shift Report - ${formatFileDate(shift.startedAt)}.pdf`)
}

/** Many shifts -> ONE PDF, each shift starting on a new page, oldest first. */
export async function exportCombinedReport(patient: Patient, shifts: Shift[]) {
  if (!shifts.length) throw new Error('No reports to export')
  const sorted = [...shifts].sort(byStart)
  const blob = await pdf(<CombinedReportsDoc patient={patient} shifts={sorted} />).toBlob()
  downloadBlob(blob, `${cleanName(patient.name)} - Shift Reports - ${rangeLabelFor(sorted)}.pdf`)
}

/** Many shifts -> one PDF per shift, bundled in a single .zip file. */
export async function exportReportsZip(patient: Patient, shifts: Shift[]) {
  if (!shifts.length) throw new Error('No reports to export')
  const sorted = [...shifts].sort(byStart)
  const zip = new JSZip()
  const used = new Map<string, number>()

  for (const shift of sorted) {
    const base = `${cleanName(patient.name)} - Shift Report - ${formatFileDate(shift.startedAt)}`
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    const filename = count === 1 ? `${base}.pdf` : `${base} (${count}).pdf`

    const blob = await pdf(<SingleReportDoc shift={shift} patient={patient} />).toBlob()
    zip.file(filename, blob)
  }

  const archive = await zip.generateAsync({ type: 'blob' })
  downloadBlob(archive, `${cleanName(patient.name)} - Shift Reports - ${rangeLabelFor(sorted)}.zip`)
}