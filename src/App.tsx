import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowUpRight,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  CircleHelp,
  FileText,
  Filter,
  Globe2,
  Link2,
  MapPin,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { deduplicateJobs, fetchBoardJobs, getBoardSearchLinks, scoreJobMatch } from './lib/jobs'
import {
  findRelevantResumeLines,
  orderResumeSections,
  parseResume,
} from './lib/resume'
import type {
  ApplicationStatus,
  BoardSource,
  Job,
  ResumeExport,
  ResumeProfile,
} from './types'
import './App.css'

const STORAGE_KEY = 'tailortrail-v1'
const STATUSES: ApplicationStatus[] = [
  'Not applied',
  'Pending',
  'Applied',
  'Interview',
  'Rejected',
]

type View = 'Overview' | 'Find jobs' | 'My resume' | 'Applications' | 'Settings'
type SavedState = {
  profile: ResumeProfile | null
  jobs: Job[]
  resumeExports: ResumeExport[]
  boards: string
  preferredLocation: string
}

const EMPTY_STATE: SavedState = {
  profile: null,
  jobs: [],
  resumeExports: [],
  boards: '',
  preferredLocation: '',
}

function readSavedState(): SavedState {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return EMPTY_STATE
    const value = JSON.parse(saved) as Partial<SavedState>
    return {
      profile: value.profile ?? null,
      jobs: Array.isArray(value.jobs) ? value.jobs : [],
      resumeExports: Array.isArray(value.resumeExports) ? value.resumeExports : [],
      boards: value.boards ?? '',
      preferredLocation: value.preferredLocation ?? '',
    }
  } catch (error) {
    console.error('Could not read saved TailorTrail data.', error)
    return EMPTY_STATE
  }
}

function sourceList(value: string): BoardSource[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [providerValue, ...companyParts] = line.split(':')
      const provider = providerValue?.trim().toLowerCase()
      const [board, ...nameParts] = companyParts.join(':').split('|')
      const token = board?.trim()
      if (
        (provider !== 'greenhouse' && provider !== 'lever') ||
        !token ||
        !/^[a-zA-Z0-9._-]+$/.test(token)
      ) {
        return []
      }
      const explicitName = nameParts.join('|').trim()
      return [
        {
          provider,
          board: token,
          company: explicitName || token,
        },
      ]
    })
}

function dateLabel(value: string): string {
  if (!value) return 'Date not listed'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date not listed'
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function safeUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

async function extractPdfText(file: File): Promise<string> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default
  const document = await pdfjsLib.getDocument({
    data: await file.arrayBuffer(),
  }).promise
  const pages: string[] = []
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    const lines: string[] = []
    let line = ''
    let lastY: number | undefined
    for (const item of content.items) {
      if (!('str' in item)) continue
      const y =
        'transform' in item && Array.isArray(item.transform)
          ? item.transform[5]
          : undefined
      if (y !== undefined && lastY !== undefined && Math.abs(y - lastY) > 2) {
        if (line.trim()) lines.push(line.trim())
        line = ''
      }
      line += `${line ? ' ' : ''}${item.str}`
      if ('hasEOL' in item && item.hasEOL) {
        if (line.trim()) lines.push(line.trim())
        line = ''
      }
      if (y !== undefined) lastY = y
    }
    if (line.trim()) lines.push(line.trim())
    pages.push(lines.join('\n'))
  }
  return pages.join('\n')
}

async function downloadTailoredResume(job: Job, profile: ResumeProfile): Promise<string> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const margin = 48
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  let y = margin
  const addText = (text: string, size: number, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    const lines = doc.splitTextToSize(text, pageWidth - margin * 2) as string[]
    const lineHeight = size * 1.4
    if (y + lines.length * lineHeight > pageHeight - margin) {
      doc.addPage()
      y = margin
    }
    doc.text(lines, margin, y)
    y += lines.length * lineHeight
  }

  doc.setTextColor(33, 45, 54)
  addText(profile.candidateName, 19, true)
  addText(`Resume tailored for ${job.title} | ${job.company}`, 11)
  addText('Source resume content is preserved; sections are reordered, not rewritten.', 9)
  y += 8

  const matched = job.matchedSkills
  const relevantSkills = [...matched, ...profile.skills.filter((skill) => !matched.includes(skill))]
  if (relevantSkills.length) {
    addText('TECHNICAL SKILLS · extracted from source resume', 10, true)
    addText(relevantSkills.join('  |  '), 10)
    y += 8
  }

  for (const section of orderResumeSections(profile, [
    ...job.matchedSkills,
    job.title,
    job.company,
  ])) {
    addText(section.title.toUpperCase(), 10, true)
    addText(section.content, 10)
    y += 8
  }

  const fileSafeCompany = job.company.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
  const fileSafeTitle = job.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
  const fileName = `${fileSafeCompany}-${fileSafeTitle}-resume.pdf`
  doc.save(fileName)
  return fileName
}

function App() {
  const [initial] = useState(readSavedState)
  const [now] = useState(() => Date.now())
  const [view, setView] = useState<View>('Overview')
  const [profile, setProfile] = useState<ResumeProfile | null>(initial.profile)
  const [jobs, setJobs] = useState<Job[]>(initial.jobs)
  const [resumeExports, setResumeExports] = useState<ResumeExport[]>(initial.resumeExports)
  const [boards, setBoards] = useState(initial.boards)
  const [preferredLocation, setPreferredLocation] = useState(initial.preferredLocation)
  const [searchText, setSearchText] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [pageError, setPageError] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [isReadingResume, setIsReadingResume] = useState(false)
  const [modal, setModal] = useState<'add-job' | 'tailor' | 'open-application' | null>(null)
  const [selectedJobId, setSelectedJobId] = useState('')
  const [jobFormError, setJobFormError] = useState('')
  const [screeningQuestion, setScreeningQuestion] = useState('')
  const [selectedStatus, setSelectedStatus] = useState<ApplicationStatus | 'All'>('All')
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ profile, jobs, resumeExports, boards, preferredLocation }),
      )
    } catch (error) {
      console.error('Could not save TailorTrail data in this browser.', error)
      queueMicrotask(() =>
        setPageError((current) =>
          current || 'Browser storage is unavailable or full. Changes may not persist after you leave.',
        ),
      )
    }
  }, [profile, jobs, resumeExports, boards, preferredLocation])

  const scoredJobs = useMemo(
    () =>
      jobs.map((job) => ({
        ...job,
        ...scoreJobMatch(profile?.skills ?? [], job, preferredLocation),
      })),
    [jobs, profile, preferredLocation],
  )
  const selectedJob = scoredJobs.find((job) => job.id === selectedJobId)

  const orderedJobs = useMemo(
    () =>
      [...scoredJobs]
        .filter((job) => {
          if (job.source.includes('official careers')) {
            const lastChecked = new Date(job.createdAt).getTime()
            if (
              !Number.isFinite(lastChecked) ||
              now - lastChecked > 7 * 24 * 60 * 60 * 1000
            ) {
              return false
            }
          }
          const query = searchText.trim().toLowerCase()
          return (
            !query ||
            `${job.title} ${job.company} ${job.location} ${job.description}`
              .toLowerCase()
              .includes(query)
          )
        })
        .sort((a, b) => b.match - a.match || b.createdAt.localeCompare(a.createdAt)),
    [scoredJobs, searchText, now],
  )

  const filteredApplications = scoredJobs.filter(
    (job) => selectedStatus === 'All' || job.status === selectedStatus,
  )

  const applicationsCount = jobs.filter((job) => job.status !== 'Not applied').length
  const interviewCount = jobs.filter((job) => job.status === 'Interview').length
  const roleSuggestions = profile
    ? [
        profile.skills.includes('Java') && 'Java Developer',
        profile.skills.includes('Java') && profile.skills.some((skill) => ['REST', 'Spring Boot', 'Microservices'].includes(skill)) && 'Java Backend Developer',
        profile.skills.includes('React') && profile.skills.some((skill) => ['Java', 'Node.js', 'TypeScript'].includes(skill)) && 'Full Stack Developer',
      ].filter((role): role is string => Boolean(role))
    : []

  async function handleResumeFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPageError('')
    if (file.size > 10 * 1024 * 1024) {
      setPageError('Resume is larger than 10 MB. Choose a smaller PDF or text file.')
      return
    }
    const isPdf = file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf')
    const isText = file.type.startsWith('text/') || file.name.toLowerCase().endsWith('.txt')
    if (!isPdf && !isText) {
      setPageError('Upload a PDF or plain-text resume. Other formats are not supported yet.')
      return
    }
    setIsReadingResume(true)
    try {
      const text = isPdf ? await extractPdfText(file) : await file.text()
      if (!text.trim()) {
        throw new Error('No selectable text was found. Scanned PDFs need OCR before they can be analyzed.')
      }
      setProfile(parseResume(file.name, text))
      setPageError('')
      setView('My resume')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Resume could not be read.'
      setPageError(message)
    } finally {
      setIsReadingResume(false)
    }
  }

  async function searchBoards() {
    setPageError('')
    setSourceError('')
    const sources = sourceList(boards)
    if (!sources.length) {
      setSourceError('Add at least one valid board source in Settings to search official career pages.')
      setView('Settings')
      return
    }
    setIsSearching(true)
    const results = await Promise.all(
      sources.map((source) =>
        fetchBoardJobs(source, profile?.skills ?? [], preferredLocation),
      ),
    )
    const foundJobs = deduplicateJobs(results.flatMap((result) => result.jobs))
    const refreshedByUrl = new Map(
      foundJobs.map((job) => [job.url.toLowerCase().replace(/\/+$/, ''), job]),
    )
    setJobs((current) => {
      const existingByUrl = new Map(
        current.map((job) => [job.url.toLowerCase().replace(/\/+$/, ''), job]),
      )
      const merged = foundJobs.map((job) => {
        const existing = existingByUrl.get(
          job.url.toLowerCase().replace(/\/+$/, ''),
        )
        return existing ? { ...job, status: existing.status } : job
      })
      const successfulSources = results.filter((result) => !result.error)
      const retained = current.filter((job) => {
        const checkedSource = successfulSources.find(
          (result) =>
            result.source.company === job.company &&
            job.source.startsWith(
              result.source.provider === 'greenhouse' ? 'Greenhouse' : 'Lever',
            ),
        )
        if (!checkedSource) return true
        const key = job.url.toLowerCase().replace(/\/+$/, '')
        return refreshedByUrl.has(key) || job.status !== 'Not applied'
      })
      return deduplicateJobs([
        ...merged,
        ...retained.filter(
          (job) =>
            !merged.some(
              (freshJob) =>
                freshJob.url.toLowerCase().replace(/\/+$/, '') ===
                job.url.toLowerCase().replace(/\/+$/, ''),
            ),
        ),
      ])
    })
    const failures = results.filter((result) => result.error)
    setSourceError(
      failures.length
        ? `${foundJobs.length} live listing(s) found. Could not check ${failures
            .map((result) => `${result.source.company} (${result.error})`)
            .join('; ')}.`
        : `${foundJobs.length} live listing(s) fetched from official career-board feeds.`,
    )
    setIsSearching(false)
    setView('Find jobs')
  }

  function updateStatus(jobId: string, status: ApplicationStatus) {
    setJobs((current) =>
      current.map((job) => (job.id === jobId ? { ...job, status } : job)),
    )
  }

  function submitManualJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setJobFormError('')
    const formData = new FormData(event.currentTarget)
    const title = String(formData.get('title') ?? '').trim()
    const company = String(formData.get('company') ?? '').trim()
    const location = String(formData.get('location') ?? '').trim()
    const postedAt = String(formData.get('postedAt') ?? '').trim()
    const salary = String(formData.get('salary') ?? '').trim()
    const url = String(formData.get('url') ?? '').trim()
    const description = String(formData.get('description') ?? '').trim()
    if (!title || !company || !description || !safeUrl(url)) {
      setJobFormError('Add a title, company, job description and valid HTTPS job link.')
      return
    }
    const id = `manual-${crypto.randomUUID()}`
    const base = {
      id,
      title,
      company,
      location: location || 'Location not listed',
      postedAt,
      salary,
      url,
      description,
    }
    setJobs((current) => [
      {
        ...base,
        source: 'Manually added · verify on company site',
        status: 'Not applied',
        ...scoreJobMatch(profile?.skills ?? [], base, preferredLocation),
        createdAt: new Date().toISOString(),
      },
      ...current,
    ])
    setModal(null)
    setView('Find jobs')
  }

  function openTailor(job: Job) {
    setSelectedJobId(job.id)
    setScreeningQuestion('')
    setModal('tailor')
  }

  function openApplication(job: Job) {
    setSelectedJobId(job.id)
    setModal('open-application')
  }

  function confirmOpenApplication() {
    if (!selectedJob || !safeUrl(selectedJob.url)) {
      setPageError('This job does not have a valid secure application URL.')
      setModal(null)
      return
    }
    window.open(selectedJob.url, '_blank', 'noopener,noreferrer')
    setModal(null)
  }

  const boardLinks = getBoardSearchLinks(
    'Java Developer Spring Boot Microservices',
  )
  const questionTerms = screeningQuestion
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .filter((term) => term.length > 2)
    .filter(
      (term) =>
        ![
          'about',
          'been',
          'can',
          'describe',
          'does',
          'experience',
          'have',
          'how',
          'into',
          'role',
          'tell',
          'that',
          'the',
          'this',
          'what',
          'when',
          'where',
          'which',
          'with',
          'would',
          'your',
        ].includes(term),
    )
  const screeningEvidence =
    profile && questionTerms.length
      ? findRelevantResumeLines(profile, questionTerms, 3)
      : []

  async function exportResume(job: Job, currentProfile: ResumeProfile) {
    try {
      const fileName = await downloadTailoredResume(job, currentProfile)
      setResumeExports((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          jobId: job.id,
          title: job.title,
          company: job.company,
          fileName,
          generatedAt: new Date().toISOString(),
        },
      ])
    } catch (error) {
      setPageError(
        error instanceof Error ? `PDF export failed: ${error.message}` : 'PDF export failed.',
      )
      setModal(null)
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => setView('Overview')}>
          <span className="brand-mark"><Sparkles size={18} /></span>
          <span>tailor<span className="brand-light">trail</span></span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {([
            ['Overview', <Sparkles key="overview-icon" size={17} />],
            ['Find jobs', <Search key="jobs-icon" size={17} />],
            ['My resume', <FileText key="resume-icon" size={17} />],
            ['Applications', <BriefcaseBusiness key="applications-icon" size={17} />],
            ['Settings', <Settings2 key="settings-icon" size={17} />],
          ] as [View, ReactNode][]).map(([item, icon]) => (
            <button
              className={`nav-item ${view === item ? 'active' : ''}`}
              key={item}
              onClick={() => setView(item)}
              type="button"
            >
              {icon}
              <span>{item}</span>
              {item === 'Applications' && applicationsCount > 0 && (
                <span className="nav-count">{applicationsCount}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <ShieldCheck size={17} />
            <div>
              <strong>Your data stays yours</strong>
              <span>Resume details are saved in this browser only.</span>
            </div>
          </div>
          <div className="sidebar-user">
            <div className="avatar">{profile?.candidateName.slice(0, 1).toUpperCase() ?? 'Y'}</div>
            <div className="sidebar-user-copy">
              <strong>{profile?.candidateName ?? 'Your workspace'}</strong>
              <span>Personal job search</span>
            </div>
            <ChevronDown size={16} />
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">Workspace <span>/</span> <strong>{view}</strong></div>
          <div className="topbar-actions">
            <span className="local-badge"><span /> Local mode</span>
            <button className="icon-button" title="Local data and privacy details" onClick={() => setView('Settings')} type="button">
              <CircleHelp size={18} />
            </button>
          </div>
        </header>

        <div className="page-content">
          {pageError && (
            <div className="notice notice-error" role="alert">
              <span>{pageError}</span>
              <button onClick={() => setPageError('')} aria-label="Dismiss error" type="button"><X size={16} /></button>
            </div>
          )}

          {view === 'Overview' && (
            <>
              <section className="welcome-row">
                <div>
                  <p className="eyebrow">{new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(now)).toUpperCase()}</p>
                  <h1>Make your next move <span>count.</span></h1>
                  <p className="page-subtitle">A clearer path from your experience to your next opportunity.</p>
                </div>
                <button className="button button-primary" onClick={() => setView(profile ? 'Find jobs' : 'My resume')} type="button">
                  <Plus size={17} /> {profile ? 'Find matching jobs' : 'Add your resume'}
                </button>
              </section>

              {!profile && (
                <section className="setup-banner">
                  <div className="setup-icon"><FileText size={22} /></div>
                  <div className="setup-copy">
                    <strong>Start with your resume</strong>
                    <p>Upload a PDF or text resume. We extract only the details already in it—no invented experience, ever.</p>
                  </div>
                  <button className="button button-dark" onClick={() => fileInput.current?.click()} disabled={isReadingResume} type="button">
                    <Upload size={16} /> {isReadingResume ? 'Reading…' : 'Upload resume'}
                  </button>
                </section>
              )}

              <section className="stats-grid" aria-label="Job search summary">
                <StatCard label="Jobs tracked" value={jobs.length} icon={<BriefcaseBusiness size={17} />} detail="from verified feeds + your links" />
                <StatCard label="Applications" value={applicationsCount} icon={<ArrowUpRight size={17} />} detail="tracked in your workspace" />
                <StatCard label="Interviews" value={interviewCount} icon={<Sparkles size={17} />} detail="you’ve moved forward" />
                <StatCard label="Resume skills" value={profile?.skills.length ?? 0} icon={<Check size={17} />} detail={profile ? 'extracted from your resume' : 'upload to get started'} />
              </section>

              <div className="content-grid">
                <section className="panel opportunities-panel">
                  <div className="panel-heading">
                    <div><h2>Best-fit opportunities</h2><p>Ranked by skills and role alignment</p></div>
                    <button className="text-button" onClick={() => setView('Find jobs')} type="button">View all <ArrowUpRight size={15} /></button>
                  </div>
                  {orderedJobs.length ? (
                    <div className="job-list compact-job-list">
                      {orderedJobs.slice(0, 4).map((job) => (
                        <JobRow key={job.id} job={job} onTailor={openTailor} onOpen={openApplication} onStatus={updateStatus} />
                      ))}
                    </div>
                  ) : (
                    <EmptyJobs onAdd={() => setModal('add-job')} onSearch={() => setView('Settings')} />
                  )}
                </section>

                <section className="panel resume-panel">
                  <div className="panel-heading">
                    <div><h2>Resume profile</h2><p>What we can substantiate</p></div>
                    <button className="icon-button panel-icon" onClick={() => setView('My resume')} aria-label="Open resume profile" type="button"><ArrowUpRight size={17} /></button>
                  </div>
                  {profile ? (
                    <>
                      <div className="resume-file"><span className="file-icon"><FileText size={18} /></span><div><strong>{profile.fileName}</strong><span>Analyzed locally · {profile.sections.length} sections</span></div><Check className="success-icon" size={17} /></div>
                      <div className="skill-label">EXTRACTED SKILLS <span>{profile.skills.length}</span></div>
                      <div className="skill-cloud">{profile.skills.slice(0, 10).map((skill) => <span className="skill-chip" key={skill}>{skill}</span>)}{profile.skills.length > 10 && <span className="skill-chip more-chip">+{profile.skills.length - 10}</span>}</div>
                      <button className="button button-outline full-button" onClick={() => setView('My resume')} type="button">Review resume profile <ArrowUpRight size={15} /></button>
                    </>
                  ) : (
                    <div className="resume-empty"><div className="resume-empty-icon"><FileText size={20} /></div><p>Upload your resume to see verified skills and role directions.</p><button className="text-button" onClick={() => fileInput.current?.click()} type="button">Choose a file <ArrowUpRight size={14} /></button></div>
                  )}
                </section>
              </div>

              <section className="source-strip">
                <div className="source-strip-icon"><Globe2 size={17} /></div>
                <div><strong>Looking across the job market?</strong><span>Open a live search on your preferred job board. Verify each listing at its source.</span></div>
                <div className="external-searches">{boardLinks.map((link) => <a href={link.url} key={link.name} target="_blank" rel="noreferrer">{link.name}<ArrowUpRight size={12} /></a>)}</div>
              </section>
            </>
          )}

          {view === 'Find jobs' && (
            <section className="view-section">
              <div className="view-heading">
                <div><p className="eyebrow">YOUR OPPORTUNITY BOARD</p><h1>Find your next role</h1><p className="page-subtitle">Official career feeds are checked live. Add other listings with their original URLs.</p></div>
                <div className="heading-actions">
                  <button className="button button-outline" onClick={() => setModal('add-job')} type="button"><Plus size={16} /> Add a job</button>
                  <button className="button button-primary" onClick={searchBoards} disabled={isSearching} type="button"><Search size={16} /> {isSearching ? 'Checking feeds…' : 'Search career feeds'}</button>
                </div>
              </div>
              <div className="search-toolbar">
                <label className="search-box"><Search size={17} /><input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search title, company, skills…" /><kbd>⌘ K</kbd></label>
                <button className="button button-filter" onClick={() => setView('Settings')} type="button"><Filter size={16} /> Preferences</button>
              </div>
              {sourceError && <div className="notice notice-info" role="status">{sourceError}</div>}
              <div className="feed-disclaimer"><ShieldCheck size={15} /><span>Career feeds show roles returned as open by Greenhouse/Lever; saved feed results older than 7 days are hidden until refreshed. Match weights: skills 70%, role 20%, location 10% (experience is not scored).</span></div>
              {orderedJobs.length ? (
                <div className="job-list full-job-list">
                  {orderedJobs.map((job) => <JobRow key={job.id} job={job} onTailor={openTailor} onOpen={openApplication} onStatus={updateStatus} />)}
                </div>
              ) : (
                <div className="panel no-results">
                  <div className="resume-empty-icon"><Search size={20} /></div>
                  <h2>{searchText ? 'No matching jobs' : 'No jobs in your board yet'}</h2>
                  <p>Search configured official career feeds or add a job description and link you found elsewhere.</p>
                  <div className="no-results-actions"><button className="button button-primary" onClick={searchBoards} disabled={isSearching} type="button">Search career feeds</button><button className="button button-outline" onClick={() => setModal('add-job')} type="button">Add a job link</button></div>
                </div>
              )}
              <section className="job-board-links">
                <div><strong>Search more job boards</strong><span>Results open on the provider; verify job status and details there.</span></div>
                <div className="external-searches">{boardLinks.map((link) => <a href={link.url} key={link.name} target="_blank" rel="noreferrer">{link.name}<ArrowUpRight size={12} /></a>)}</div>
              </section>
            </section>
          )}

          {view === 'My resume' && (
            <section className="view-section">
              <div className="view-heading">
                <div><p className="eyebrow">THE FACTS FIRST</p><h1>Your resume profile</h1><p className="page-subtitle">Only information found in your uploaded resume is used for matching.</p></div>
                <button className="button button-primary" onClick={() => fileInput.current?.click()} disabled={isReadingResume} type="button"><Upload size={16} /> {isReadingResume ? 'Reading…' : profile ? 'Replace resume' : 'Upload resume'}</button>
              </div>
              {profile ? (
                <>
                  <div className="profile-summary panel">
                    <div className="profile-avatar">{profile.candidateName.slice(0, 1).toUpperCase()}</div>
                    <div className="profile-main"><div className="profile-title"><h2>{profile.candidateName}</h2><span className="verified-tag"><Check size={13} /> Source verified</span></div><p>{profile.fileName} · {profile.sections.length} sections detected · processed in this browser</p></div>
                    <button className="button button-outline" onClick={() => setProfile(null)} type="button">Remove resume</button>
                  </div>
                  <div className="resume-detail-grid">
                    <section className="panel">
                      <div className="panel-heading"><div><h2>Extracted technical skills</h2><p>Detected in the resume text—review for accuracy.</p></div><span className="count-pill">{profile.skills.length} found</span></div>
                      {profile.skills.length ? <div className="skill-cloud detail-skills">{profile.skills.map((skill) => <span className="skill-chip" key={skill}>{skill}</span>)}</div> : <p className="muted-copy">No skills from the supported technology list were detected. Your original resume is still preserved for job-specific tailoring.</p>}
                      <div className="analysis-note"><ShieldCheck size={15} /><span>Skills are detected only when present in the resume. This is a local keyword scan, not an AI-generated assessment.</span></div>
                    </section>
                    <section className="panel">
                      <div className="panel-heading"><div><h2>Possible role directions</h2><p>Skill-based suggestions, not claims about past titles.</p></div></div>
                      {roleSuggestions.length ? <div className="role-suggestions">{roleSuggestions.map((role) => <div className="role-line" key={role}><BriefcaseBusiness size={15} /><span>{role}</span><span className="role-source">Based on detected skills</span></div>)}</div> : <p className="muted-copy">Add more resume detail or supported technical skills to see role directions.</p>}
                    </section>
                  </div>
                  <section className="panel source-resume-panel">
                    <div className="panel-heading"><div><h2>Resume sections</h2><p>Original extracted text. No experience or qualifications have been added.</p></div><span className="count-pill">{profile.sections.length} sections</span></div>
                    {profile.sections.map((section, index) => <div className="source-section" key={`${section.title}-${index}`}><h3>{section.title}</h3><pre>{section.content}</pre></div>)}
                  </section>
                  <section className="panel export-history-panel">
                    <div className="panel-heading"><div><h2>Generated resume history</h2><p>Records of job-specific PDFs downloaded from this browser.</p></div><span className="count-pill">{resumeExports.length}</span></div>
                    {resumeExports.length ? (
                      <div className="export-history-list">
                        {[...resumeExports].reverse().map((entry) => (
                          <div className="export-history-row" key={entry.id}>
                            <span className="file-icon"><FileText size={17} /></span>
                            <div><strong>{entry.title}</strong><span>{entry.company} · {entry.fileName} · {dateLabel(entry.generatedAt)}</span></div>
                            <button
                              className="button button-outline small-button"
                              disabled={!scoredJobs.some((job) => job.id === entry.jobId)}
                              onClick={() => {
                                const job = scoredJobs.find((candidate) => candidate.id === entry.jobId)
                                if (job) openTailor(job)
                              }}
                              type="button"
                            >
                              Generate again
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted-copy history-empty">Your job-specific resume exports will appear here.</p>
                    )}
                  </section>
                </>
              ) : (
                <div className="panel no-results">
                  <div className="resume-empty-icon"><Upload size={20} /></div><h2>Upload your existing resume</h2><p>PDF and plain-text files up to 10 MB are supported. Scanned image PDFs need OCR first.</p>
                  <button className="button button-primary" onClick={() => fileInput.current?.click()} disabled={isReadingResume} type="button">{isReadingResume ? 'Reading…' : 'Choose resume file'}</button>
                </div>
              )}
            </section>
          )}

          {view === 'Applications' && (
            <section className="view-section">
              <div className="view-heading"><div><p className="eyebrow">KEEP EVERY THREAD</p><h1>Application tracker</h1><p className="page-subtitle">Update status manually as you move through each process.</p></div></div>
              <div className="status-filters" aria-label="Filter by application status">
                {(['All', ...STATUSES] as const).map((status) => <button className={`filter-pill ${selectedStatus === status ? 'selected' : ''}`} key={status} onClick={() => setSelectedStatus(status)} type="button">{status}{status === 'All' && <span>{jobs.length}</span>}</button>)}
              </div>
              {filteredApplications.length ? (
                <div className="job-list full-job-list">
                  {filteredApplications.map((job) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      onTailor={openTailor}
                      onOpen={openApplication}
                      onStatus={updateStatus}
                    />
                  ))}
                </div>
              ) : (
                <div className="panel no-results">
                  <div className="resume-empty-icon"><BriefcaseBusiness size={20} /></div>
                  <h2>No applications in this view</h2>
                  <p>Add jobs to your board, then update their status as you apply.</p>
                  <button className="button button-outline" onClick={() => setView('Find jobs')} type="button">Browse jobs</button>
                </div>
              )}
            </section>
          )}

          {view === 'Settings' && (
            <section className="view-section">
              <div className="view-heading"><div><p className="eyebrow">MAKE IT YOURS</p><h1>Search preferences</h1><p className="page-subtitle">Configure live career feeds and location preferences for matching.</p></div></div>
              <div className="settings-grid">
                <section className="panel settings-panel">
                  <div className="panel-heading"><div><h2>Official career boards</h2><p>Search active roles directly from configured Greenhouse or Lever feeds.</p></div><Globe2 size={18} /></div>
                  <label className="field-label" htmlFor="boards">Board sources</label>
                  <textarea id="boards" value={boards} onChange={(event) => setBoards(event.target.value)} placeholder={'greenhouse:board-token|Company name\nlever:company-site|Company name'} rows={5} />
                  <p className="field-help">One per line: <code>greenhouse:board-token|Company name</code> or <code>lever:company-site|Company name</code>. Get the board token/site from the company’s official careers page. No jobs are shown until a feed returns them.</p>
                  <button className="button button-primary" onClick={searchBoards} disabled={isSearching} type="button"><Search size={16} /> {isSearching ? 'Checking…' : 'Check configured boards'}</button>
                  {sourceError && <div className="notice notice-info settings-notice">{sourceError}</div>}
                </section>
                <section className="panel settings-panel">
                  <div className="panel-heading"><div><h2>Location preference</h2><p>Used as one small component of the transparent match score.</p></div><MapPin size={18} /></div>
                  <label className="field-label" htmlFor="preferred-location">Preferred location</label>
                  <input id="preferred-location" value={preferredLocation} onChange={(event) => setPreferredLocation(event.target.value)} placeholder="e.g. Bengaluru, India or Remote" />
                    <div className="analysis-note"><ShieldCheck size={15} /><span>All resume text and preferences stay in your browser. Career board queries go directly to Greenhouse/Lever public feeds.</span></div>
                  <div className="settings-divider" />
                  <div className="panel-heading settings-subheading"><div><h2>Other job boards</h2><p>These searches open on each provider. Import the original URL and description to track a listing.</p></div></div>
                  <div className="settings-board-links">{boardLinks.map((link) => <a href={link.url} key={link.name} target="_blank" rel="noreferrer">{link.name}<ArrowUpRight size={13} /></a>)}</div>
                </section>
                <section className="panel settings-panel privacy-panel">
                  <ShieldCheck size={20} /><div><h2>Private by default</h2><p>Your extracted resume, job notes and application statuses are stored in local browser storage. Nothing is sent to an AI service. Clear browser storage to remove saved data.</p></div>
                </section>
              </div>
            </section>
          )}
        </div>
      </main>

      <input ref={fileInput} className="visually-hidden" type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={handleResumeFile} />

      {modal === 'add-job' && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null) }}>
          <section className="dialog add-job-dialog" role="dialog" aria-modal="true" aria-labelledby="add-job-title">
            <div className="dialog-header"><div><p className="eyebrow">SAVE AN OPPORTUNITY</p><h2 id="add-job-title">Add a job listing</h2></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(null)} type="button"><X size={18} /></button></div>
            <p className="dialog-intro">Paste the original job details. We’ll calculate a resume match and keep the link marked as user-provided.</p>
            <form onSubmit={submitManualJob}>
              <div className="form-grid">
                <label><span>Job title *</span><input name="title" required placeholder="Java Backend Developer" /></label>
                <label><span>Company *</span><input name="company" required placeholder="Company name" /></label>
                <label><span>Location</span><input name="location" placeholder="Remote, Bengaluru…" /></label>
                <label><span>Posting date</span><input name="postedAt" type="date" /></label>
                <label><span>Salary range</span><input name="salary" placeholder="If listed" /></label>
                <label><span>Official job URL (HTTPS) *</span><input name="url" type="url" required placeholder="https://…" /></label>
              </div>
              <label className="form-textarea"><span>Job description *</span><textarea name="description" rows={6} required placeholder="Paste the job requirements and responsibilities…" /></label>
              {jobFormError && <div className="notice notice-error">{jobFormError}</div>}
              <div className="dialog-actions"><button className="button button-outline" onClick={() => setModal(null)} type="button">Cancel</button><button className="button button-primary" type="submit"><Plus size={16} /> Add to tracker</button></div>
            </form>
          </section>
        </div>
      )}

      {modal === 'tailor' && selectedJob && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null) }}>
          <section className="dialog tailor-dialog" role="dialog" aria-modal="true" aria-labelledby="tailor-title">
            <div className="dialog-header"><div><p className="eyebrow">JOB-SPECIFIC RESUME</p><h2 id="tailor-title">Tailor for {selectedJob.company}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(null)} type="button"><X size={18} /></button></div>
            {profile ? (
              <>
                <p className="dialog-intro">This local export reorders your existing resume sections and skills to highlight relevant evidence. It does not generate or rewrite claims.</p>
                <div className="tailor-target"><div className="company-monogram">{selectedJob.company.slice(0, 1).toUpperCase()}</div><div><strong>{selectedJob.title}</strong><span>{selectedJob.company} · {selectedJob.location}</span></div><MatchBadge match={selectedJob.match} /></div>
                <div className="tailor-evidence">
                  <div><h3>Skills in both</h3><div className="skill-cloud">{selectedJob.matchedSkills.length ? selectedJob.matchedSkills.map((skill) => <span className="skill-chip matched-chip" key={skill}><Check size={12} />{skill}</span>) : <span className="muted-copy">No overlapping supported skills detected.</span>}</div></div>
                  {selectedJob.missingSkills.length > 0 && <div><h3>Listed by job, not found in your resume</h3><div className="skill-cloud">{selectedJob.missingSkills.slice(0, 8).map((skill) => <span className="skill-chip missing-chip" key={skill}>{skill}</span>)}</div></div>}
                  <div><h3>Relevant resume statements · verbatim</h3>{findRelevantResumeLines(profile, [...selectedJob.matchedSkills, selectedJob.title], 3).length ? <ul className="evidence-list">{findRelevantResumeLines(profile, [...selectedJob.matchedSkills, selectedJob.title], 3).map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}</ul> : <p className="muted-copy">No matching resume statements found. The PDF will retain your original content without adding new claims.</p>}</div>
                  <div className="screening-helper">
                    <h3>Screening question evidence</h3>
                    <label className="field-label" htmlFor="screening-question">Paste a question to find relevant resume wording</label>
                    <textarea
                      id="screening-question"
                      rows={2}
                      value={screeningQuestion}
                      onChange={(event) => setScreeningQuestion(event.target.value)}
                      placeholder="e.g. Describe your experience building REST APIs"
                    />
                    {screeningQuestion && (
                      screeningEvidence.length ? (
                        <ul className="evidence-list">{screeningEvidence.map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}</ul>
                      ) : (
                        <p className="muted-copy">No matching source wording was found. Don’t claim experience that isn’t in your resume.</p>
                      )
                    )}
                    <p className="field-help">Evidence only—TailorTrail does not invent an answer or fill the employer’s form.</p>
                  </div>
                </div>
                <div className="notice notice-info tailoring-notice"><ShieldCheck size={15} /><span>ATS-friendly PDF includes your original resume text, with relevant existing skills prioritized. Review it before applying.</span></div>
                <div className="dialog-actions"><button className="button button-outline" onClick={() => setModal(null)} type="button">Close</button><button className="button button-primary" onClick={() => exportResume(selectedJob, profile)} type="button"><ArrowDownToLine size={16} /> Download tailored PDF</button></div>
              </>
            ) : (
              <div className="no-resume-prompt"><p>Upload a resume before generating a job-specific version.</p><button className="button button-primary" onClick={() => { setModal(null); setView('My resume'); fileInput.current?.click() }} type="button"><Upload size={16} /> Upload resume</button></div>
            )}
          </section>
        </div>
      )}

      {modal === 'open-application' && selectedJob && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null) }}>
          <section className="dialog confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="open-application-title">
            <div className="confirm-icon"><Link2 size={20} /></div>
            <button className="icon-button confirm-close" aria-label="Close dialog" onClick={() => setModal(null)} type="button"><X size={18} /></button>
            <p className="eyebrow">LEAVE TAILORTRAIL</p><h2 id="open-application-title">Open the application page?</h2>
            <p className="dialog-intro">You’re going to <strong>{selectedJob.company}</strong>’s job page. TailorTrail will not fill or submit forms. Review the details and submit only when you’re ready.</p>
            {!selectedJob.source.includes('official careers') && <div className="notice notice-info">This listing was added manually. Confirm the URL and job are legitimate before sharing personal information.</div>}
            <div className="dialog-actions"><button className="button button-outline" onClick={() => setModal(null)} type="button">Stay here</button><button className="button button-primary" onClick={confirmOpenApplication} type="button">Continue to job page <ArrowUpRight size={15} /></button></div>
          </section>
        </div>
      )}
    </div>
  )
}

function StatCard({ label, value, icon, detail }: { label: string; value: number; icon: ReactNode; detail: string }) {
  return <article className="stat-card"><div className="stat-top"><span>{label}</span><span className="stat-icon">{icon}</span></div><div className="stat-value">{value}</div><div className="stat-detail">{detail}</div></article>
}

function MatchBadge({ match }: { match: number }) {
  const tone = match >= 70 ? 'high' : match >= 45 ? 'medium' : 'low'
  return <div className={`match-badge ${tone}`}><span>{match}%</span><small>match</small></div>
}

function JobRow({ job, onTailor, onOpen, onStatus }: {
  job: Job
  onTailor: (job: Job) => void
  onOpen: (job: Job) => void
  onStatus: (jobId: string, status: ApplicationStatus) => void
}) {
  return (
    <article className="job-row">
      <div className="company-monogram">{job.company.slice(0, 1).toUpperCase()}</div>
      <div className="job-details">
        <div className="job-title-line"><h3>{job.title}</h3><span className={`source-tag ${job.source.includes('official careers') ? 'verified' : ''}`}>{job.source.includes('official careers') ? <ShieldCheck size={12} /> : <Link2 size={12} />}{job.source.includes('official careers') ? 'Official feed' : 'Unverified link'}</span></div>
        <div className="job-meta"><strong>{job.company}</strong><span>·</span><span><MapPin size={13} />{job.location}</span>{job.salary && <><span>·</span><span>{job.salary}</span></>}</div>
        <div className="job-tags">{job.matchedSkills.slice(0, 3).map((skill) => <span className="job-tag" key={skill}>{skill}</span>)}{job.matchedSkills.length > 3 && <span className="job-tag more-chip">+{job.matchedSkills.length - 3}</span>}</div>
        <div className="job-source-line">
          {job.postedAt
            ? `${job.source.includes('Greenhouse') ? 'Updated' : 'Posted'} ${dateLabel(job.postedAt)}`
            : 'Posting date not listed'}
          {job.source.includes('official careers') && <> <span>·</span> Checked {dateLabel(job.createdAt)}</>}
          <span>·</span> {job.source}
        </div>
      </div>
      <MatchBadge match={job.match} />
      <div className="job-actions">
        <label className="status-select-label"><span className="visually-hidden">Application status</span><select value={job.status} onChange={(event) => onStatus(job.id, event.target.value as ApplicationStatus)} aria-label={`Application status for ${job.title} at ${job.company}`}>{STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>
        <button className="button button-outline small-button" onClick={() => onTailor(job)} type="button"><Sparkles size={14} /> Tailor</button>
        <button className="icon-button job-link-button" onClick={() => onOpen(job)} aria-label={`Review application page for ${job.title} at ${job.company}`} type="button"><ArrowUpRight size={17} /></button>
      </div>
      <details className="job-description">
        <summary>Original job description <ChevronDown size={14} /></summary>
        <p>{job.description || 'No description was returned for this listing.'}</p>
        <div className="job-description-footer">
          <span>Match uses skills, role and location; years of experience are not scored.</span>
          <button className="text-button" onClick={() => onOpen(job)} type="button">Review application link <ArrowUpRight size={13} /></button>
        </div>
      </details>
    </article>
  )
}

function EmptyJobs({ onAdd, onSearch }: { onAdd: () => void; onSearch: () => void }) {
  return <div className="empty-jobs"><div className="resume-empty-icon"><BriefcaseBusiness size={20} /></div><h3>Your job board is ready</h3><p>Connect an official career feed or save a job link and description you found.</p><div className="empty-actions"><button className="text-button" onClick={onSearch} type="button">Configure career feeds <ArrowUpRight size={14} /></button><button className="text-button" onClick={onAdd} type="button">Add a listing <Plus size={14} /></button></div></div>
}

export default App
