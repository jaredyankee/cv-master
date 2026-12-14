/**
 * Exporting applications, in one of two formats:
 *
 *   csv  one row per application: company, role, stage, fit, the job
 *        description and the built resume as text. For a spreadsheet.
 *   zip  one folder per application with the job description and the
 *        resume as Markdown and RenderCV YAML, plus an index. For files.
 * Runs entirely in the browser on the
 * applications the dashboard already holds, so an export costs no Netlify
 * invocation or Neon query.
 *
 * What gets exported is whatever the list's filters show. The filters are
 * the export's filters: there is one set of controls to learn, and what you
 * see in the list is what lands in the file.
 *
 * Pure functions except `downloadExport`, which touches the DOM.
 */

import { toRenderCvYaml } from './resumeYaml.js'
import { statusLabel } from './status.js'
import { zipFiles } from './zip.js'
import { applicationLabel } from '../components/Dashboard/applicationUtils.js'

const clean = v => String(v ?? '').trim()
const list  = v => (Array.isArray(v) ? v : [])

/** A filesystem-safe slug: lowercase ASCII, hyphens, at most 60 chars. */
export function slugify(text) {
    return clean(text)
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/, '')
}

const isoDay = iso => {
    const t = Date.parse(iso ?? '')
    return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : 'undated'
}

const dateRange = (start, end) => {
    const s = clean(start), e = clean(end)
    if (s && e) return `${s} – ${e}`
    return s || e
}

/**
 * The built resume as Markdown, for reading or pasting into a document.
 * A format transform only: every line comes from the built resume.
 *
 * @param {object} ja  the `job_application` object of an analysis
 */
export function resumeMarkdown(ja) {
    const r = ja ?? {}
    const c = r.contact ?? {}
    const out = []

    if (clean(c.name)) out.push(`# ${clean(c.name)}`, '')
    if (clean(c.title)) out.push(`**${clean(c.title)}**`, '')
    const contactLine = [c.location, c.email, c.phone, ...list(c.links)].map(clean).filter(Boolean)
    if (contactLine.length) out.push(contactLine.join(' · '), '')

    if (clean(r.summary)) out.push('## Summary', '', clean(r.summary), '')

    const experience = list(r.experience).filter(e => clean(e?.company) || clean(e?.title))
    if (experience.length) {
        out.push('## Experience', '')
        for (const e of experience) {
            const head = [clean(e.title), clean(e.company)].filter(Boolean).join(', ')
            out.push(`### ${head}`)
            const when = dateRange(e.startDate, e.endDate)
            if (when) out.push(`*${when}*`)
            out.push('')
            for (const h of list(e.highlights).map(clean).filter(Boolean)) out.push(`- ${h}`)
            out.push('')
        }
    }

    const education = list(r.education).filter(e => clean(e?.school))
    if (education.length) {
        out.push('## Education', '')
        for (const e of education) {
            out.push(`### ${clean(e.school)}`)
            const degree = [clean(e.degree), clean(e.area)].filter(Boolean).join(', ')
            const when = dateRange(e.startDate, e.endDate)
            const meta = [degree, when && `*${when}*`].filter(Boolean).join(' · ')
            if (meta) out.push(meta)
            out.push('')
            for (const h of list(e.highlights).map(clean).filter(Boolean)) out.push(`- ${h}`)
            out.push('')
        }
    }

    const skills = list(r.skills)
        .map(s => ({ category: clean(s?.category), items: list(s?.items).map(clean).filter(Boolean) }))
        .filter(s => s.items.length)
    if (skills.length) {
        out.push('## Skills', '')
        for (const s of skills) out.push(s.category ? `- **${s.category}:** ${s.items.join(', ')}` : `- ${s.items.join(', ')}`)
        out.push('')
    }

    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/** One CSV field, quoted when it has to be. */
function csvField(value) {
    const s = String(value ?? '')
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Rows to CSV text. CRLF line ends and a BOM, so Excel opens it as UTF-8
 * with the rows split; multi-line cells stay one cell because they're quoted.
 */
function toCsv(rows) {
    return '\uFEFF' + rows.map(r => r.map(csvField).join(',')).join('\r\n') + '\r\n'
}

/** The export formats, in menu order. */
export const EXPORT_FORMATS = [
    { value: 'csv', label: 'CSV' },
    { value: 'zip', label: 'ZIP' },
]

/**
 * One row per application: who, where it stands, the fit, the posting and
 * the built resume. The resume is the Markdown version — readable in a cell,
 * and pasteable into a document as-is.
 *
 * Spreadsheet apps cap a cell at 32,767 characters. Nothing is cut here: the
 * CSV holds every word, and an unusually long posting is the spreadsheet's
 * limit to show, not this file's to hide.
 *
 * @param {object[]} apps  in the order they should be listed
 * @returns {string}
 */
export function buildExportCsv(apps) {
    const rows = [['company', 'role', 'stage', 'added', 'fit', 'fit_rationale', 'job_description', 'application']]
    for (const app of list(apps)) {
        const ja = app.response?.job_application ?? null
        rows.push([
            clean(app.companyName),
            clean(app.jobTitle) || applicationLabel(app),
            statusLabel(app.status),
            isoDay(app.createdAt),
            app.response?.fit_criteria?.level ?? '',
            clean(app.response?.fit_criteria?.rationale),
            clean(app.jobDescription),
            ja ? resumeMarkdown(ja).trim() : '',
        ])
    }
    return toCsv(rows)
}

/**
 * The files of an export, in archive order.
 *
 * Each application gets `<date>-<company>-<role>/` holding:
 *   job-description.txt   the posting as pasted
 *   resume.md             the built resume, readable
 *   resume.yaml           the same resume in RenderCV's schema
 * The resume files are left out for an application with no analysis yet.
 * `index.csv` at the root lists every application with its folder.
 *
 * @param {object[]} apps  in the order they should be listed
 * @returns {{ path: string, content: string }[]}
 */
export function buildExportFiles(apps) {
    const files = []
    const used = new Set()
    const rows = [['folder', 'company', 'role', 'stage', 'fit', 'added', 'has_resume']]

    for (const app of list(apps)) {
        const base = [isoDay(app.createdAt), slugify(app.companyName), slugify(app.jobTitle)]
            .filter(Boolean).join('-') || 'application'
        // The same company, role and day twice gets a suffix rather than a merge.
        let folder = base
        for (let n = 2; used.has(folder); n++) folder = `${base}-${n}`
        used.add(folder)

        const ja = app.response?.job_application ?? null
        files.push({ path: `${folder}/job-description.txt`, content: clean(app.jobDescription) + '\n' })
        if (ja) {
            files.push({ path: `${folder}/resume.md`, content: resumeMarkdown(ja) })
            files.push({ path: `${folder}/resume.yaml`, content: toRenderCvYaml(ja) })
        }

        rows.push([
            folder,
            clean(app.companyName),
            clean(app.jobTitle) || applicationLabel(app),
            statusLabel(app.status),
            app.response?.fit_criteria?.level ?? '',
            isoDay(app.createdAt),
            ja ? 'yes' : 'no',
        ])
    }

    // CRLF and a BOM so Excel opens it as UTF-8 with the rows split.
    const csv = '﻿' + rows.map(r => r.map(csvField).join(',')).join('\r\n') + '\r\n'
    return [{ path: 'index.csv', content: csv }, ...files]
}

/**
 * The archive's file name, naming the filters so two exports on one day
 * don't read as the same thing: `cv-master-applied-target-strong-match-2026-12-14.csv`.
 *
 * @param {{ status?: string, fits?: string[], query?: string }} view
 */
export function exportFileName(view = {}, format = 'zip', now = new Date()) {
    const parts = [
        view.status && slugify(view.status),
        ...list(view.fits).map(f => (f === 'none' ? 'not-assessed' : slugify(f))),
        view.query && slugify(view.query),
    ].filter(Boolean)
    const label = parts.length ? parts.join('-') : 'all'
    const ext = format === 'csv' ? 'csv' : 'zip'
    return `cv-master-${label}-${now.toISOString().slice(0, 10)}.${ext}`
}

/** Builds the export in the chosen format and hands it to the browser as a download. */
export function downloadExport(apps, view, format = 'csv') {
    const blob = format === 'zip'
        ? new Blob([zipFiles(buildExportFiles(apps))], { type: 'application/zip' })
        : new Blob([buildExportCsv(apps)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = exportFileName(view, format)
    document.body.appendChild(a)
    a.click()
    a.remove()
    // Revoked later, not at once: some browsers start the download
    // asynchronously and would find the URL already gone.
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
