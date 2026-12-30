export type ApplicationStatus =
  | 'Not applied'
  | 'Pending'
  | 'Applied'
  | 'Interview'
  | 'Rejected'

export type ResumeSection = {
  title: string
  content: string
}

export type ResumeProfile = {
  fileName: string
  rawText: string
  sections: ResumeSection[]
  skills: string[]
  candidateName: string
}

export type Job = {
  id: string
  title: string
  company: string
  location: string
  postedAt: string
  salary: string
  url: string
  description: string
  source: string
  status: ApplicationStatus
  match: number
  matchedSkills: string[]
  missingSkills: string[]
  createdAt: string
}

export type BoardSource = {
  provider: 'greenhouse' | 'lever'
  board: string
  company: string
}

export type ResumeExport = {
  id: string
  jobId: string
  title: string
  company: string
  fileName: string
  generatedAt: string
}
