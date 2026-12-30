import type { ResumeProfile, ResumeSection } from '../types'

export const TECH_SKILLS = [
  'Spring Boot',
  'Microservices',
  'TypeScript',
  'JavaScript',
  'PostgreSQL',
  'Kubernetes',
  'Hibernate',
  'MongoDB',
  'React',
  'Docker',
  'Maven',
  'JUnit',
  'Jenkins',
  'Kafka',
  'Redis',
  'MySQL',
  'Node.js',
  'AWS',
  'Azure',
  'REST',
  'SQL',
  'Java',
  'Spring',
  'Git',
  'HTML',
  'CSS',
] as const

const SECTION_TITLES: Record<string, string> = {
  summary: 'Professional Summary',
  'professional summary': 'Professional Summary',
  objective: 'Objective',
  experience: 'Experience',
  'work experience': 'Experience',
  employment: 'Experience',
  'professional experience': 'Experience',
  skills: 'Skills',
  'technical skills': 'Technical Skills',
  projects: 'Projects',
  education: 'Education',
  certifications: 'Certifications',
  certificate: 'Certifications',
}

function normalizeHeading(line: string): string | undefined {
  const key = line
    .trim()
    .replace(/[:|]+$/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
  return SECTION_TITLES[key]
}

export function extractSkills(text: string): string[] {
  const lowerText = text.toLowerCase()
  return TECH_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escaped.toLowerCase()}([^a-z0-9]|$)`).test(
      lowerText,
    )
  })
}

export function parseResume(fileName: string, rawText: string): ResumeProfile {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
  const sections: ResumeSection[] = []
  let currentTitle = 'Resume'
  let currentLines: string[] = []

  const saveSection = () => {
    const content = currentLines.join('\n').trim()
    if (content) sections.push({ title: currentTitle, content })
  }

  for (const line of lines) {
    const title = normalizeHeading(line)
    if (title) {
      saveSection()
      currentTitle = title
      currentLines = []
    } else if (line) {
      currentLines.push(line)
    }
  }
  saveSection()

  const firstLine = lines.find((line) => line.length > 1) ?? 'Resume'
  const candidateName =
    firstLine.length <= 60 && !/https?:|@/.test(firstLine)
      ? firstLine
      : 'Candidate'

  return {
    fileName,
    rawText: rawText.trim(),
    sections,
    skills: extractSkills(rawText),
    candidateName,
  }
}

export function findRelevantResumeLines(
  profile: ResumeProfile,
  terms: string[],
  limit = 3,
): string[] {
  const normalizedTerms = terms.map((term) => term.toLowerCase())
  return profile.rawText
    .split(/\n|(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 35)
    .map((line) => ({
      line,
      score: normalizedTerms.reduce(
        (score, term) => score + (line.toLowerCase().includes(term) ? 1 : 0),
        0,
      ),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ line }) => line)
}

export function orderResumeSections(
  profile: ResumeProfile,
  terms: string[],
): ResumeSection[] {
  const normalizedTerms = terms.map((term) => term.toLowerCase())
  return profile.sections.map((section) => ({
    ...section,
    content: section.content
      .split('\n')
      .map((line, index) => ({
        line,
        index,
        score: normalizedTerms.reduce(
          (score, term) =>
            score + (line.toLowerCase().includes(term) ? 1 : 0),
          0,
        ),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ line }) => line)
      .join('\n'),
  }))
}
