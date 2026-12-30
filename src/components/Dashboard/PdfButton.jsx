import { useState } from 'react'
import { appRequest } from '../../api'
import { RENDERCV_THEMES, pickTheme } from '../../lib/resumeYaml'
import '../common/CopyButton.css'
import './PdfButton.css'

const THEME_KEY = 'cv-master:pdf-theme'

/** The last theme chosen in this browser. Storage can be unavailable. */
function storedTheme() {
    try { return pickTheme(localStorage.getItem(THEME_KEY)) } catch { return pickTheme() }
}

const wait = ms => new Promise(r => setTimeout(r, ms))

/**
 * Downloads one application's built resume as a PDF, rendered by RenderCV
 * on the server (GET /resume-pdf). Renders what is saved, so it is shown
 * only outside edit mode.
 *
 * Props:
 *   applicationId: string
 */
export default function PdfButton({ applicationId }) {
    const [theme, setTheme] = useState(storedTheme)
    const [state, setState] = useState('idle')   // 'idle' | 'busy' | 'error'
    const [error, setError] = useState(null)

    function chooseTheme(next) {
        setTheme(next)
        try { localStorage.setItem(THEME_KEY, next) } catch { /* private mode */ }
    }

    async function download() {
        setState('busy')
        setError(null)
        const endpoint = `/resume-pdf?id=${encodeURIComponent(applicationId)}&theme=${encodeURIComponent(theme)}`
        try {
            let res = await appRequest(endpoint, 'GET', { Accept: 'application/pdf' })
            // A cold service can miss the first deadline; one quiet retry
            // usually lands on the now-warm instance.
            if (res.status === 504) {
                await wait(2000)
                res = await appRequest(endpoint, 'GET', { Accept: 'application/pdf' })
            }
            if (!res.ok) {
                let message = `PDF failed (${res.status})`
                try { message = (await res.json()).message ?? message } catch { /* no body */ }
                throw new Error(message)
            }
            const blob = await res.blob()
            const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'resume.pdf'
            const url = URL.createObjectURL(blob)
            const a = Object.assign(document.createElement('a'), { href: url, download: name })
            document.body.appendChild(a)
            a.click()
            a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            setState('idle')
        } catch (err) {
            setError(err?.message || 'PDF failed')
            setState('error')
        }
    }

    return (
        <span className="pdf-control">
            <select
                className="pdf-theme"
                value={theme}
                onChange={e => chooseTheme(e.target.value)}
                aria-label="RenderCV theme"
                disabled={state === 'busy'}
            >
                {RENDERCV_THEMES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button
                type="button"
                className={`copy-btn ${state === 'error' ? 'is-error' : ''}`.trim()}
                onClick={download}
                disabled={state === 'busy'}
                title={error ?? 'Render with RenderCV and download'}
                aria-live="polite"
            >
                {state === 'busy' ? 'Rendering…' : state === 'error' ? 'PDF failed' : 'Download PDF'}
            </button>
            {error && <span className="pdf-error" role="alert">{error}</span>}
        </span>
    )
}
