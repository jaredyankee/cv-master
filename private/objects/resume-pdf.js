import { getJobApplication } from "../db/job-applications.js"
import { shapeApplication } from "./job-application.js"
// A pure module shared with the browser: the PDF is rendered from exactly
// the YAML the Export and Copy as YAML buttons give the user.
import { toRenderCvDocument, pickTheme } from "../../src/lib/resumeYaml.js"

/**
 * Renders one application's built resume to PDF through the RenderCV
 * service (render-service/). Synchronous: a warm render takes about a
 * second, well inside the function limit, and there is no model call.
 *
 * Env:
 *   RENDER_SERVICE_URL    — base URL of the render service
 *   RENDER_SERVICE_TOKEN  — the shared secret it checks (its RENDER_TOKEN)
 *
 * Never logs the resume or RenderCV's error text: both quote the profile.
 */

/** Below Netlify's 10 s synchronous limit, so we answer before it does. */
const RENDER_TIMEOUT_MS = 8500

export const renderConfigured = () =>
    Boolean(process.env.RENDER_SERVICE_URL && process.env.RENDER_SERVICE_TOKEN)

/**
 * @param {string} userId
 * @param {string} id      application id
 * @param {string} [theme] one of RENDERCV_THEMES; anything else is the default
 * @returns {Promise<{ ok: true, pdf: Buffer, fileName: string } | { ok: false, status: number, error: string }>}
 */
export const renderApplicationPdf = async (userId, id, theme) => {
    if (!renderConfigured()) {
        return { ok: false, status: 501, error: "PDF rendering isn't set up on this deployment." }
    }

    const row = await getJobApplication(userId, id)
    if (!row) return { ok: false, status: 404, error: "Application not found" }
    const app = shapeApplication(row)
    const ja = app.response?.job_application
    if (!ja) return { ok: false, status: 409, error: "This application has no built resume yet." }

    const url = `${process.env.RENDER_SERVICE_URL.replace(/\/+$/, "")}/render`
    let res
    try {
        res = await fetch(url, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${process.env.RENDER_SERVICE_TOKEN}`,
                "Content-Type": "application/yaml; charset=utf-8",
            },
            body: toRenderCvDocument(ja, { theme: pickTheme(theme) }),
            signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
        })
    } catch (err) {
        const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError"
        console.error(`resume-pdf: render service ${timedOut ? "timed out" : "unreachable"}`)
        return {
            ok: false,
            status: timedOut ? 504 : 502,
            error: timedOut
                ? "The PDF service is waking up. Try again in a few seconds."
                : "Couldn't reach the PDF service.",
        }
    }

    if (res.status === 422) {
        // RenderCV's own words: which field it rejected and why. For the
        // user, who can fix it by editing the resume; not for the logs.
        return { ok: false, status: 422, error: `RenderCV rejected this resume:\n${await res.text()}` }
    }
    if (!res.ok) {
        console.error(`resume-pdf: render service answered ${res.status}`)
        const error = res.status === 401
            ? "The PDF service refused the request. Check RENDER_SERVICE_TOKEN."
            : "The PDF service failed."
        return { ok: false, status: 502, error }
    }

    const name = [ja.contact?.name, app.companyName].filter(Boolean).join(" ")
    const fileName = `${name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "_") || "resume"}.pdf`
    return { ok: true, pdf: Buffer.from(await res.arrayBuffer()), fileName }
}
