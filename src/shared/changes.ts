// What went into a run or a release: its commits and the work items linked to them.

export interface ChangeCommit {
  id: string
  /** The first line of the message. */
  message: string
  author: string
  at: number | null
  url: string | null
}

export interface ChangeWorkItem {
  id: number
  type: string
  title: string
  state: string
  assignedTo: string | null
  url: string
}

export interface ChangesView {
  commits: ChangeCommit[]
  workItems: ChangeWorkItem[]
  moreCommits: boolean
  moreWorkItems: boolean
  /** What the lists cover, or why they're empty, such as "Since Release-41 (20261214.3)." */
  note: string | null
}

export const MAX_CHANGES = 50
