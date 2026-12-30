import { useState } from 'react'
import FitBadge from './FitBadge'
import StatusControl from './StatusControl'
import Progress from '../common/Progress'
import CopyButton from '../common/CopyButton'
import EditableSection from '../common/EditableSection'
import CoverLetterSection from './CoverLetterSection'
import HiringReview from './HiringReview'
import { TextField, TextAreaField, EntryListEditor } from '../common/fields'
import { BUILD_PHRASES } from '../common/phrases'
import { toRenderCvYaml } from '../../lib/resumeYaml'
import PdfButton from './PdfButton'
import { applicationLabel, formatDate, analysisState } from './applicationUtils'
import { WARN_ON_FIT } from '../../schemas/jobApplication'

const has = v => Array.isArray(v) ? v.length > 0 : Boolean(v && String(v).trim())
const dates = (start, end) => [start, end].filter(has).join(' – ')

const INTENT_LABEL = {
    qualification: 'Qualification',
    gap:           'Gap',
    culture_fit:   'Culture fit',
    warning:       'Warning',
}

function Section({ label, action = null, children, className = '' }) {
    return (
        <section className={`block ${className}`.trim()}>
            <div className="block-head">
                <p className="section-label">{label}</p>
                {action}
            </div>
            {children}
        </section>
    )
}

/** Long text with a "show more" clamp — the model is generous with prose. */
function Clamped({ text, limit = 420, long: longClamp = false, moreLabel = 'Show more', lessLabel = 'Show less' }) {
    const [open, setOpen] = useState(false)
    const overflows = text.length > limit
    const cls = ['prose', overflows && !open && 'is-clamped', longClamp && 'clamp-long']
        .filter(Boolean).join(' ')
    return (
        <div>
            <pre className={cls}>{text}</pre>
            {overflows && (
                <button type="button" className="more-btn" onClick={() => setOpen(v => !v)}>
                    {open ? lessLabel : moreLabel}
                </button>
            )}
        </div>
    )
}

function BuiltResume({ ja }) {
    return (
        <div className="resume">
            {ja.contact && (
                <header className="resume-head">
                    <h3 className="resume-name">{ja.contact.name}</h3>
                    {has(ja.contact.title) && <p className="resume-title">{ja.contact.title}</p>}
                    <p className="resume-contact">
                        {[ja.contact.location, ja.contact.email, ja.contact.phone].filter(has).map((b, i) => (
                            <span key={i}>{b}</span>
                        ))}
                    </p>
                </header>
            )}

            {has(ja.summary) && <p className="resume-summary">{ja.summary}</p>}

            {has(ja.experience) && (
                <div className="resume-section">
                    <p className="section-label">Experience</p>
                    {ja.experience.map((e, i) => (
                        <article key={i} className="entry">
                            <div className="entry-head">
                                <div>
                                    <div className="entry-title">{e.title}</div>
                                    <div className="entry-sub">{e.company}</div>
                                </div>
                                <div className="entry-dates">{dates(e.startDate, e.endDate)}</div>
                            </div>
                            {has(e.highlights) && (
                                <ul className="bullets">
                                    {e.highlights.map((h, j) => <li key={j}>{h}</li>)}
                                </ul>
                            )}
                        </article>
                    ))}
                </div>
            )}

            {has(ja.education) && (
                <div className="resume-section">
                    <p className="section-label">Education</p>
                    {ja.education.map((e, i) => {
                        const qualification = [e.degree, e.area].filter(has).join(', ')
                        return (
                        <article key={i} className="entry">
                            <div className="entry-head">
                                <div>
                                    <div className="entry-title">{e.school}</div>
                                    {has(qualification) && <div className="entry-sub">{qualification}</div>}
                                </div>
                                <div className="entry-dates">{dates(e.startDate, e.endDate)}</div>
                            </div>
                            {has(e.highlights) && (
                                <ul className="bullets">
                                    {e.highlights.map((h, j) => <li key={j}>{h}</li>)}
                                </ul>
                            )}
                        </article>
                        )
                    })}
                </div>
            )}

            {has(ja.skills) && (
                <div className="resume-section">
                    <p className="section-label">Skills</p>
                    {ja.skills.map((s, i) => (
                        <div key={i} className="skill-row">
                            <span className="skill-category">{s.category}</span>
                            <span className="skill-items">{(s.items ?? []).join(' · ')}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

const BUILT_ROLE_FIELDS = [
    { key: 'company',   label: 'Company' },
    { key: 'title',     label: 'Title' },
    { key: 'startDate', label: 'Start', mono: true },
    { key: 'endDate',   label: 'End',   mono: true },
]

const BUILT_SCHOOL_FIELDS = [
    { key: 'school',    label: 'School' },
    // area and degree are their own fields: resume renderers lay them out
    // distinctly, and RenderCV rejects an entry with no area.
    { key: 'area',      label: 'Field of study', placeholder: 'Computer Science' },
    { key: 'degree',    label: 'Degree', placeholder: 'BS' },
    { key: 'startDate', label: 'Start', mono: true },
    { key: 'endDate',   label: 'End',   mono: true },
]

/**
 * Editor for the built resume. Everything the model assembled is editable —
 * the point is to trim and reword before applying — but the fit assessment
 * and letter outline are not touched, since those are the analysis rather
 * than the deliverable.
 */
function BuiltResumeEditor({ draft, setDraft }) {
    const set = patch => setDraft({ ...draft, ...patch })
    const c = draft.contact ?? {}
    const setContact = patch => set({ contact: { ...c, ...patch } })

    return (
        <>
            <TextField label="Name"     value={c.name}     onChange={v => setContact({ name: v })} />
            <TextField label="Headline" value={c.title}    onChange={v => setContact({ title: v })} />
            <TextField label="Location" value={c.location} onChange={v => setContact({ location: v })} />
            <TextField label="Email"    value={c.email}    onChange={v => setContact({ email: v })} type="email" />
            <TextField label="Phone"    value={c.phone}    onChange={v => setContact({ phone: v })} mono />

            <TextAreaField
                label="Summary" rows={4}
                value={draft.summary}
                onChange={v => set({ summary: v })}
            />

            <div className="field-row">
                <span className="field-name">Experience</span>
                <EntryListEditor
                    value={draft.experience} onChange={v => set({ experience: v })}
                    fields={BUILT_ROLE_FIELDS}
                    list={{ key: 'highlights', label: 'Highlights', itemLabel: 'highlight', addLabel: 'Add highlight' }}
                    blank={() => ({ company: '', title: '', startDate: '', endDate: '', highlights: [] })}
                    entryLabel="Role" addLabel="Add role"
                />
            </div>

            <div className="field-row">
                <span className="field-name">Education</span>
                <EntryListEditor
                    value={draft.education} onChange={v => set({ education: v })}
                    fields={BUILT_SCHOOL_FIELDS}
                    list={{ key: 'highlights', label: 'Highlights', itemLabel: 'highlight', addLabel: 'Add highlight' }}
                    blank={() => ({ school: '', area: '', degree: '', startDate: '', endDate: '', highlights: [] })}
                    entryLabel="School" addLabel="Add school"
                />
            </div>

            <div className="field-row">
                <span className="field-name">Skills</span>
                <EntryListEditor
                    value={draft.skills} onChange={v => set({ skills: v })}
                    fields={[{ key: 'category', label: 'Category' }]}
                    list={{ key: 'items', label: 'Skills', itemLabel: 'skill', addLabel: 'Add skill' }}
                    blank={() => ({ category: '', items: [] })}
                    entryLabel="Group" addLabel="Add group"
                />
            </div>
        </>
    )
}

function CoverLetter({ cl }) {
    return (
        <>
            {has(cl.mission) && cl.mission !== 'N/A' && (
                <div className="note">
                    <span className="note-label">Mission</span>
                    <p className="prose">{cl.mission}</p>
                </div>
            )}
            {has(cl.culture) && (
                <div className="note">
                    <span className="note-label">Culture</span>
                    <p className="prose">{cl.culture}</p>
                </div>
            )}
            {(cl.intents ?? []).map((intent, i) => (
                <article key={i} className={`intent intent-${intent.category}`}>
                    <header className="intent-head">
                        <span className="intent-category">{INTENT_LABEL[intent.category] ?? intent.category}</span>
                        {typeof intent.confidence === 'number' && (
                            <span className="intent-confidence" title="How confident the model is that this belongs in the letter">
                                <span className="confidence-bar">
                                    <span style={{ width: `${Math.max(0, Math.min(100, intent.confidence))}%` }} />
                                </span>
                                {intent.confidence}
                            </span>
                        )}
                    </header>
                    <p className="prose">{intent.rationale}</p>
                    {has(intent.blurb) && <p className="intent-blurb">{intent.blurb}</p>}
                </article>
            ))}
        </>
    )
}

/**
 * One application, on its own screen: what you entered, and the model's
 * analysis once it lands. Laid out in two columns on wide viewports —
 * the built resume beside the letter outline and your own inputs.
 *
 * Props:
 *   application:   Application
 *   onBack()
 *   onSaveResume:  async (jobApplication) => void — omit for read-only
 *   statuses:      string[] — the lifecycle stages, in order
 *   onSetStatus:   async (status) => void — omit for read-only
 *   onDelete()     opens the confirm; omit to offer no delete
 *   hasLetterBank: boolean — the user has cover letter paragraphs to build from
 *   onBuildLetter() — starts building the cover letter; omit to offer no build
 *   onSaveLetter:  async (coverLetter) => void — persists an edited letter
 *   onReviewResume() — runs the hiring manager review again; omit for read-only
 */
export default function ApplicationDetail({
    application, onBack, onSaveResume, statuses = [], onSetStatus, onDelete,
    hasLetterBank = false, onBuildLetter, onSaveLetter, onReviewResume,
}) {
    const { jobDescription = '', notes = '', questions = [], response = null, createdAt } = application
    const state = analysisState(application)

    const { fit_criteria, job_application: ja, cover_letter: cl, answers = [], ai_filter } = response ?? {}
    const aiNotes = response?.notes

    const resumeActions = (
        <span className="resume-actions">
            <CopyButton text={() => toRenderCvYaml(ja)} label="Copy as YAML" copiedLabel="Copied" />
            <PdfButton applicationId={application.id} />
        </span>
    )

    return (
        <div className="detail">
            <div className="detail-topline">
                <button type="button" className="back-btn" onClick={onBack}>
                    <span aria-hidden="true">←</span> All applications
                </button>
                {/* Not while the analysis runs: the background function writes
                    the row when it finishes, so a delete now would find nothing
                    to delete and the application would reappear on reload. */}
                {onDelete && (
                    <button
                        type="button"
                        className="btn btn-warning btn-sm"
                        onClick={onDelete}
                        disabled={state === 'pending'}
                        title={state === 'pending' ? 'Available once the analysis finishes' : undefined}
                    >
                        Delete
                    </button>
                )}
            </div>

            <header className="detail-head">
                <h1 className="detail-title">{applicationLabel(application)}</h1>
                <div className="detail-meta">
                    <span className="meta-date">Added {formatDate(createdAt)}</span>
                    {fit_criteria?.level && <FitBadge level={fit_criteria.level} />}
                </div>
                {/* The fit badge is the model's verdict; this is yours. They sit
                    together because the pair is the answer to "where is this
                    one" — but the status is the row you actually maintain. */}
                <StatusControl
                    value={application.status}
                    statuses={statuses}
                    onChange={onSetStatus}
                />
            </header>

            {state === 'pending' && (
                <Progress phrases={BUILD_PHRASES} startedAt={new Date(createdAt).getTime()} />
            )}

            {state === 'failed' && (
                <div className="alert alert-error">
                    <strong>The analysis didn&rsquo;t complete.</strong> {application.error}
                </div>
            )}

            {ai_filter?.detected && (
                <div className="alert alert-flag">
                    <strong>Hidden instruction in the posting.</strong> {ai_filter.detail}
                </div>
            )}

            <div className="detail-grid">
                {/* Main panel: the deliverable. */}
                <div className="detail-col detail-col-main">
                    {ja && (onSaveResume ? (
                        <EditableSection
                            label="Built resume"
                            framed
                            value={ja}
                            onSave={onSaveResume}
                            action={resumeActions}
                            view={v => <BuiltResume ja={v} />}
                            edit={(d, set) => <BuiltResumeEditor draft={d} setDraft={set} />}
                        />
                    ) : (
                        <Section
                            label="Built resume"
                            className="block-framed"
                            action={resumeActions}
                        >
                            <BuiltResume ja={ja} />
                        </Section>
                    ))}

                    {/* Built on request, once the analysis exists: it reads the fit. */}
                    {state === 'ready' && (
                        <CoverLetterSection
                            application={application}
                            hasBank={hasLetterBank}
                            onBuild={onBuildLetter}
                            onSave={onSaveLetter}
                        />
                    )}

                    <Section label="Job description">
                        <Clamped text={jobDescription} long moreLabel="Show full description" />
                    </Section>
                </div>

                {/* Side column: why it fits, then how to write about it. */}
                <div className="detail-col detail-col-side">
                    {fit_criteria && (
                        <section className="fit">
                            <p className="section-label">Fit</p>
                            <Clamped text={fit_criteria.rationale} limit={260} moreLabel="Full rationale" lessLabel="Less" />
                            {WARN_ON_FIT.has(fit_criteria.level) && (
                                <p className="fit-warning">This one may not be worth the tokens.</p>
                            )}
                        </section>
                    )}

                    {/* Between the verdict on you and the plan for the letter: the
                        reader's view of what you're about to send. */}
                    {ja && <HiringReview application={application} onReview={onReviewResume} />}

                    {cl && <Section label="Cover letter outline"><CoverLetter cl={cl} /></Section>}

                    {has(answers) && (
                        <Section label="Your questions, answered">
                            {answers.map((a, i) => (
                                <div key={i} className="note">
                                    <span className="note-label">{a.question}</span>
                                    <p className="prose">{a.answer}</p>
                                </div>
                            ))}
                        </Section>
                    )}

                    {has(aiNotes) && (
                        <Section label="Notes from the model">
                            <p className="prose">{aiNotes}</p>
                        </Section>
                    )}

                    {has(notes) && (
                        <Section label="Your notes">
                            <pre className="prose">{notes}</pre>
                        </Section>
                    )}

                    {has(questions) && (
                        <Section label={`Questions you added (${questions.length})`}>
                            <ol className="bullets">
                                {questions.map((q, i) => <li key={i}>{q}</li>)}
                            </ol>
                        </Section>
                    )}
                </div>
            </div>
        </div>
    )
}
