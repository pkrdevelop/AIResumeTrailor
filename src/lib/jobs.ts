import type { BoardSource, Job } from '../types'
import { TECH_SKILLS } from './resume'

type GreenhousePosting = {
  id: number
  title: string
  updated_at?: string
  location?: { name?: string }
  absolute_url: string
  content?: string
}

type LeverPosting = {
  id: string
  text: string
  createdAt?: number
  categories?: { location?: string }
  hostedUrl: string
  description?: string
  descriptionPlain?: string
  lists?: Array<{ text?: string; content?: string }>
}

export type BoardResult = {
  source: BoardSource
  jobs: Job[]
  error?: string
}

export function extractJobSkills(description: string): string[] {
  const lowerText = description.toLowerCase()
  return TECH_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escaped.toLowerCase()}([^a-z0-9]|$)`).test(
      lowerText,
    )
  })
}

export function scoreJobMatch(
  resumeSkills: string[],
  job: Pick<Job, 'title' | 'description' | 'location'>,
  preferredLocation = '',
): { match: number; matchedSkills: string[]; missingSkills: string[] } {
  const requirements = extractJobSkills(job.description)
  const matchedSkills = requirements.filter((skill) =>
    resumeSkills.includes(skill),
  )
  const missingSkills = requirements.filter(
    (skill) => !resumeSkills.includes(skill),
  )
  if (!resumeSkills.length) {
    return { match: 0, matchedSkills, missingSkills }
  }
  const skillScore = requirements.length
    ? matchedSkills.length / requirements.length
    : 0
  const roleScore =
    /java|backend|back-end|spring boot|full.stack/i.test(job.title) ? 1 : 0.4
  const locationScore =
    !preferredLocation ||
    job.location.toLowerCase().includes(preferredLocation.toLowerCase()) ||
    /remote|hybrid/i.test(job.location)
      ? 1
      : 0
  const match = Math.round(skillScore * 70 + roleScore * 20 + locationScore * 10)

  return { match, matchedSkills, missingSkills }
}

function stripHtml(value = ''): string {
  const document = new DOMParser().parseFromString(value, 'text/html')
  document.querySelectorAll('br').forEach((element) => element.replaceWith('\n'))
  document
    .querySelectorAll('p, li, div, h1, h2, h3, h4, section')
    .forEach((element) => element.append('\n'))
  return (
    document.body.textContent
      ?.replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() ?? ''
  )
}

function makeJob(
  fields: Omit<Job, 'status' | 'match' | 'matchedSkills' | 'missingSkills' | 'createdAt'>,
  resumeSkills: string[],
  preferredLocation: string,
): Job {
  return {
    ...fields,
    status: 'Not applied',
    ...scoreJobMatch(resumeSkills, fields, preferredLocation),
    createdAt: new Date().toISOString(),
  }
}

async function fetchGreenhouse(
  source: BoardSource,
  resumeSkills: string[],
  preferredLocation: string,
): Promise<Job[]> {
  const response = await fetch(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(source.board)}/jobs?content=true`,
  )
  if (!response.ok) throw new Error(`Greenhouse returned ${response.status}`)
  const data = (await response.json()) as { jobs?: GreenhousePosting[] }

  return (data.jobs ?? []).map((posting) =>
    makeJob(
      {
        id: `greenhouse-${source.board}-${posting.id}`,
        title: posting.title,
        company: source.company,
        location: posting.location?.name ?? 'Location not listed',
        postedAt: posting.updated_at ?? '',
        salary: '',
        url: posting.absolute_url,
        description: stripHtml(posting.content),
        source: 'Greenhouse · official careers',
      },
      resumeSkills,
      preferredLocation,
    ),
  )
}

async function fetchLever(
  source: BoardSource,
  resumeSkills: string[],
  preferredLocation: string,
): Promise<Job[]> {
  const response = await fetch(
    `https://api.lever.co/v0/postings/${encodeURIComponent(source.board)}?mode=json`,
  )
  if (!response.ok) throw new Error(`Lever returned ${response.status}`)
  const postings = (await response.json()) as LeverPosting[]

  return postings.map((posting) => {
    const additionalLists =
      posting.lists?.map((list) => `${list.text ?? ''} ${list.content ?? ''}`) ?? []
    const description = [
      posting.descriptionPlain ?? stripHtml(posting.description),
      ...additionalLists,
    ]
      .filter(Boolean)
      .join('\n')

    return makeJob(
      {
        id: `lever-${source.board}-${posting.id}`,
        title: posting.text,
        company: source.company,
        location: posting.categories?.location ?? 'Location not listed',
        postedAt: posting.createdAt
          ? new Date(posting.createdAt).toISOString()
          : '',
        salary: '',
        url: posting.hostedUrl,
        description,
        source: 'Lever · official careers',
      },
      resumeSkills,
      preferredLocation,
    )
  })
}

export async function fetchBoardJobs(
  source: BoardSource,
  resumeSkills: string[],
  preferredLocation: string,
): Promise<BoardResult> {
  try {
    const jobs =
      source.provider === 'greenhouse'
        ? await fetchGreenhouse(source, resumeSkills, preferredLocation)
        : await fetchLever(source, resumeSkills, preferredLocation)
    return { source, jobs }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown network error'
    return { source, jobs: [], error: message }
  }
}

export function deduplicateJobs(jobs: Job[]): Job[] {
  const seen = new Set<string>()
  return jobs.filter((job) => {
    const key = job.url.toLowerCase().replace(/\/+$/, '')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function getBoardSearchLinks(query: string): Array<{ name: string; url: string }> {
  const encoded = encodeURIComponent(query)
  return [
    { name: 'LinkedIn', url: `https://www.linkedin.com/jobs/search/?keywords=${encoded}` },
    { name: 'Naukri', url: `https://www.naukri.com/${encoded.replace(/%20/g, '-')}-jobs` },
    { name: 'Indeed', url: `https://www.indeed.com/jobs?q=${encoded}` },
    { name: 'Glassdoor', url: `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${encoded}` },
  ]
}
