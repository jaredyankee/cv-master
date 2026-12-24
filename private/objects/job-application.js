import { SYSTEM_PROMPTS } from "../registry/prompts.js"
import { structured } from "../lib/providers/index.js"
import { JOB_APPLICATION_TOOL, FIT_LEVELS, INTENT_CATEGORIES } from "../registry/schema.js"
import { getResumeDumpByUser } from "../db/resume-dump.js"
import { shapeDump } from "./resume-dump.js"
import {
    insertJobApplication,
    getJobApplication,
    listJobApplications as listJobApplicationRows,
    updateJobApplicationResume,
    updateJobApplicationStatus,
    deleteJobApplication,
    listStatusValues,
} from "../db/job-applications.js"
import { linkLeadToApplication } from "../db/job-leads.js"
import { reviewBuiltResume, SKIP_AUTO_REVIEW } from "./hiring-review.js"
// Namespaced: this module already has its own lighter `str` for the AI-output
// path, which must not gain the length caps meant for user-submitted edits.
import * as n from "../lib/normalize.js"
import { LIST_PAGE_SIZE, MAX_RESPONSE_BYTES } from "../lib/limits.js"

// Fit assessment + resume assembly is judgment-heavy, so this uses the
// current Opus with adaptive thinking (on by default there). Forced tool_choice
// is fine alongside thinking on the Claude API.
export const MODEL = "claude-opus-5"
const MAX_TOKENS = 16000

// ── shaping ──────────────────────────────────────────────────

/** Maps a job_applications row to the Application shape the UI uses. */
export const shapeApplication = (row) => ({
    id:          row.id,
    createdAt:   row.created_at,
    updatedAt:   row.updated_at,
    status:      row.status,
    companyName: row.company_name ?? "",
    jobTitle:    row.job_title ?? "",
    jobDescription: row.job_description,
    notes:       row.notes ?? "",
    questions:   Array.isArray(row.additional_questions) ? row.additional_questions : [],
    response: row.fit_level
        ? {
            fit_criteria: { level: row.fit_level, rationale: row.fit_rationale ?? "" },
            job_application: {
                contact:    row.app_contact ?? {},
                summary:    row.app_summary ?? "",
                experience: row.app_experience ?? [],
                education:  row.app_education ?? [],
                skills:     row.app_skills ?? [],
            },
            cover_letter: {
                mission: row.cl_mission ?? "",
                culture: row.cl_culture ?? "",
                intents: row.cl_intents ?? [],
            },
            notes:     row.ai_notes ?? "",
            answers:   row.ai_answers ?? [],
            ai_filter: row.ai_filter_detected
                ? { detected: true, detail: row.ai_filter_detail ?? "" }
                : null,
        }
        : null,
    // Built on request, after the analysis — null until the user asks.
    coverLetter: row.cl_letter ?? null,
    // The hiring manager's read of the built resume; runs after the analysis.
    hmReview: row.hm_review ?? null,
})

// ── request building ─────────────────────────────────────────

const str = v => (typeof v === "string" ? v.trim() : "")

/**
 * Builds the messages.create() payload. Exported so the prompt shape can be
 * tested without calling the API.
 *
 * The dump goes in a cache-marked system block: a user firing off several
 * applications in a row re-reads it from cache instead of paying for it again.
 */
export function buildRequest(dump, { jobDescription, notes = "", questions = [], buildNotes = "" }) {
    const sections = [
        `JOB DESCRIPTION:\n${str(jobDescription)}`,
    ]
    if (str(notes)) sections.push(`NOTES FROM THE CANDIDATE:\n${str(notes)}`)
    const qs = (questions ?? []).map(str).filter(Boolean)
    if (qs.length) sections.push(`QUESTIONS THE APPLICATION ASKS:\n${qs.map((q, i) => `${i + 1}. ${q}`).join("\n")}`)

    // The dump rides in the system prompt rather than the user message: it is
    // the same text for every application this user builds, so providers that
    // cache the system prompt get to reuse it. Provider-neutral — one string
    // in, one string out; each adapter decides how to send it.
    return {
        system: [
            SYSTEM_PROMPTS.BUILD_JOB_APPLICATION,
            `RESUME DUMP (the candidate's complete profile, JSON):\n${JSON.stringify(dump, null, 2)}`,
            // Standing instructions, the same for every build, so they sit
            // with the dump in the cacheable system prompt.
            ...(n.text(buildNotes)
                ? [`BUILD NOTES (the candidate's standing instructions for every resume):\n${n.text(buildNotes)}`]
                : []),
        ].join("\n\n"),
        user: sections.join("\n\n"),
    }
}

// ── result validation ────────────────────────────────────────

const arr = v => (Array.isArray(v) ? v : [])
const strs = v => arr(v).map(str).filter(Boolean)

/**
 * Coerces the tool input into exactly what the row needs. Anything the model
 * got structurally wrong is dropped rather than stored. Throws only when the
 * fit level is unusable, since the row cannot be written without it.
 */
export function normalizeResult(input) {
    const level = str(input?.fit_criteria?.level)
    if (!FIT_LEVELS.includes(level)) {
        throw new Error(`Model returned an unknown fit level: ${JSON.stringify(level)}`)
    }
    const ja = input.job_application ?? {}
    const cl = input.cover_letter ?? {}
    const contact = ja.contact ?? {}

    return {
        company_name:  str(input.company_name) || null,
        job_title:     str(input.job_title) || null,
        fit_level:     level,
        fit_rationale: str(input.fit_criteria?.rationale) || null,
        app_contact: {
            name:     str(contact.name),
            title:    str(contact.title),
            location: str(contact.location),
            email:    str(contact.email),
            phone:    str(contact.phone),
            links:    strs(contact.links),
        },
        app_summary: str(ja.summary) || null,
        app_experience: arr(ja.experience).map(e => ({
            company:    str(e?.company),
            title:      str(e?.title),
            startDate:  str(e?.startDate),
            endDate:    str(e?.endDate),
            highlights: strs(e?.highlights),
        })).filter(e => e.company || e.title),
        app_education: arr(ja.education).map(e => ({
            school:     str(e?.school),
            area:       str(e?.area),
            degree:     str(e?.degree),
            startDate:  str(e?.startDate),
            endDate:    str(e?.endDate),
            highlights: strs(e?.highlights),
        })).filter(e => e.school),
        app_skills: arr(ja.skills).map(s => ({
            category: str(s?.category),
            items:    strs(s?.items),
        })).filter(s => s.items.length),
        cl_mission: str(cl.mission) || null,
        cl_culture: str(cl.culture) || null,
        cl_intents: arr(cl.intents).map(i => ({
            category:   INTENT_CATEGORIES.includes(i?.category) ? i.category : "warning",
            confidence: Math.max(0, Math.min(100, Math.round(Number(i?.confidence) || 0))),
            rationale:  str(i?.rationale),
            ...(str(i?.blurb) ? { blurb: str(i.blurb) } : {}),
        })).filter(i => i.rationale),
        ai_notes: str(input.notes) || null,
        ai_answers: arr(input.answers).map(a => ({
            question: str(a?.question),
            answer:   str(a?.answer),
        })).filter(a => a.question),
        ai_filter_detected: Boolean(input.ai_filter?.detected),
        ai_filter_detail:   input.ai_filter?.detected ? (str(input.ai_filter.detail) || null) : null,
    }
}

// ── handlers ─────────────────────────────────────────────────

/**
 * Background handler: load the dump, run the model, write the row.
 *
 * @param {string} apiKey
 * @param {{ userId: string, id: string, jobDescription: string, notes?: string, questions?: string[] }} payload
 * @returns {Promise<{ ok: true, application: object } | { ok: false, error: string }>}
 */
export const createJobApplication = async (apiKey, payload, provider) => {
    const { userId, id, jobDescription, notes = "", questions = [], leadId = null } = payload ?? {}
    if (!userId) return { ok: false, error: "User id is missing" }
    if (!id)     return { ok: false, error: "Application id is missing" }
    if (!str(jobDescription)) return { ok: false, error: "Job description is missing" }

    const dumpRow = await getResumeDumpByUser(userId)
    if (!dumpRow) return { ok: false, error: "No resume dump on file for this user" }
    const dump = shapeDump(dumpRow)

    const { system, user } = buildRequest(dump, {
        jobDescription, notes, questions, buildNotes: dumpRow.build_notes ?? "",
    })

    // Judgment-heavy: assembling a resume and scoring fit is where the
    // frontier model earns its price.
    const result = await structured({
        provider,
        apiKey,
        role: "reasoning",
        system,
        user,
        tool: JOB_APPLICATION_TOOL,
        maxTokens: MAX_TOKENS,
        // Anthropic-only; the other adapters ignore it.
        thinking: { type: "adaptive" },
    })

    if (!result.ok) {
        const hint = result.status === 401 ? " — check the API key for this provider"
            : result.status === 429 ? " — rate limited, try again shortly"
            : ""
        return { ok: false, error: `${result.provider ?? "model"} request failed: ${result.error}${hint}` }
    }

    let fields
    try {
        fields = normalizeResult(result.data)
    } catch (err) {
        return { ok: false, error: err.message }
    }

    const row = await insertJobApplication({
        id,
        user_id:              userId,
        resume_dump_id:       dumpRow.id,
        job_description:      str(jobDescription),
        notes:                str(notes) || null,
        additional_questions: strs(questions),
        ...fields,
    })

    // Tie the lead to what it became. Only now: the row is written once the
    // analysis exists, so linking any earlier would point the foreign key at
    // nothing. Scoped to the user, so a forged leadId can't touch someone
    // else's lead. And never fatal — the application is the thing the user
    // asked for, and it exists; a lead still showing "not started" is a
    // cosmetic miss, not a reason to report the whole request as failed.
    if (leadId) {
        try {
            await linkLeadToApplication(userId, leadId, row.id)
        } catch (err) {
            console.error(`Could not link lead to application: ${err?.message ?? err}`)
        }
    }

    // The hiring manager's read follows in the same invocation, once the row
    // exists: the analysis is what the user asked for and is already saved,
    // so the review can only add to it. Skipped for long shots (rule 5); the
    // UI offers it on request there.
    if (!SKIP_AUTO_REVIEW.has(fields.fit_level)) {
        try {
            const reviewed = await reviewBuiltResume(apiKey, { userId, applicationId: row.id, reviewId: "auto" }, provider)
            if (reviewed.ok) return { ok: true, application: reviewed.application }
            console.error(`Hiring manager review failed: ${reviewed.error}`)
        } catch (err) {
            console.error(`Hiring manager review failed: ${err?.message ?? err}`)
        }
    }

    return { ok: true, application: shapeApplication(row) }
}

/**
 * Coerces a client-submitted built resume into the shape the app_* columns
 * expect. Same defensive posture as the dump: shape it, don't trust it.
 */
export const normalizeBuiltResume = (ja) => {
    const j = ja ?? {}
    const c = j.contact ?? {}

    return {
        contact: {
            name:     n.str(c.name),
            title:    n.str(c.title),
            location: n.str(c.location),
            email:    n.str(c.email),
            phone:    n.str(c.phone),
            links:    n.strList(c.links),
        },
        summary: n.text(j.summary),
        experience: n.objList(j.experience, e => ({
            company:    n.str(e.company),
            title:      n.str(e.title),
            startDate:  n.str(e.startDate),
            endDate:    n.str(e.endDate),
            highlights: n.strList(e.highlights),
        }), e => e.company || e.title),
        education: n.objList(j.education, e => ({
            school:     n.str(e.school),
            area:       n.str(e.area),
            degree:     n.str(e.degree),
            startDate:  n.str(e.startDate),
            endDate:    n.str(e.endDate),
            highlights: n.strList(e.highlights),
        }), e => e.school),
        skills: n.objList(j.skills, s => ({
            category: n.str(s.category),
            items:    n.strList(s.items),
        }), s => s.category && s.items.length),
    }
}

/**
 * Persists a user-edited built resume for one application. The fit assessment
 * and cover-letter outline are untouched — editing the resume is tailoring the
 * deliverable, not redoing the analysis.
 *
 * @returns {Promise<{ ok: true, application: object } | { ok: false, error: string }>}
 */
export const saveJobApplicationResume = async (userId, id, jobApplication) => {
    if (!userId) return { ok: false, error: "User id is missing" }
    if (!id)     return { ok: false, error: "Application id is missing" }
    if (!jobApplication || typeof jobApplication !== "object") {
        return { ok: false, error: "job_application is missing" }
    }

    const row = await updateJobApplicationResume(userId, id, normalizeBuiltResume(jobApplication))
    if (!row) return { ok: false, error: "Application not found" }

    return { ok: true, application: shapeApplication(row) }
}

/** Poll target: the shaped application if its row exists for this user, else null. */
export const getJobApplicationPoll = async (userId, id) => {
    const row = await getJobApplication(userId, id)
    return row ? shapeApplication(row) : null
}

/**
 * Moves one application along the user's lifecycle.
 *
 * The status is checked against the enum before it reaches SQL. Postgres would
 * reject an unknown label anyway, but as a 500 with a driver message in it;
 * checking here makes it a 400 that names the bad value, and keeps a
 * guessed-at status from ever being sent.
 *
 * @returns {Promise<{ ok: true, application: object } | { ok: false, error: string }>}
 */
export const saveJobApplicationStatus = async (userId, id, status) => {
    if (!userId) return { ok: false, error: "User id is missing" }
    if (!id)     return { ok: false, error: "Application id is missing" }

    const allowed = await listStatusValues()
    if (!allowed.includes(status)) {
        return { ok: false, error: `Unknown status ${JSON.stringify(status)}` }
    }

    const row = await updateJobApplicationStatus(userId, id, status)
    if (!row) return { ok: false, error: "Application not found" }

    return { ok: true, application: shapeApplication(row) }
}

// Application ids are uuids, and Postgres throws on anything that isn't one
// rather than matching nothing — so an id straight off the query string is
// checked first, and a malformed one is simply not found instead of a 500.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Deletes one application. There is no soft delete and no undo: the row holds
 * the posting, the fit analysis and the built resume, and "delete" means the
 * user wants that gone, not hidden.
 *
 * @returns {Promise<{ ok: true, id: string } | { ok: false, error: string }>}
 */
export const removeJobApplication = async (userId, id) => {
    if (!userId) return { ok: false, error: "User id is missing" }
    if (!id)     return { ok: false, error: "Application id is missing" }
    if (!UUID.test(id)) return { ok: false, error: "Application not found" }

    const row = await deleteJobApplication(userId, id)
    if (!row) return { ok: false, error: "Application not found" }

    return { ok: true, id: row.id }
}

/**
 * One page of the user's applications, newest first, shaped for the UI — plus
 * the statuses they can be moved between.
 *
 * Paged because the whole list outgrew Lambda's 6 MB response cap: each
 * application carries its JD, built resume, letter and review. A page is at
 * most `limit` rows *and* at most MAX_RESPONSE_BYTES, whichever comes first,
 * so a handful of very large applications can't push one page over either.
 * `nextOffset` is null on the last page.
 *
 * The statuses ride along with the list rather than getting their own endpoint:
 * the dashboard already makes this call on load, and a second round trip for a
 * list that changes with a migration would be an invocation and a Neon query
 * per page view for nothing.
 */
export const listJobApplications = async (userId, { limit, offset } = {}) => {
    const size = Math.min(Math.max(Number.parseInt(limit, 10) || LIST_PAGE_SIZE, 1), LIST_PAGE_SIZE)
    const start = Math.max(Number.parseInt(offset, 10) || 0, 0)

    // One extra row says whether there is a next page without a COUNT query.
    const [rows, statuses] = await Promise.all([
        listJobApplicationRows(userId, { limit: size + 1, offset: start }),
        listStatusValues(),
    ])

    const applications = []
    let bytes = 0
    for (const row of rows.slice(0, size)) {
        const app = shapeApplication(row)
        const appBytes = Buffer.byteLength(JSON.stringify(app), "utf8")
        // Always take at least one, or a single oversized row would stall paging.
        if (applications.length > 0 && bytes + appBytes > MAX_RESPONSE_BYTES) break
        applications.push(app)
        bytes += appBytes
    }

    const more = applications.length < rows.length
    return { applications, statuses, nextOffset: more ? start + applications.length : null }
}
