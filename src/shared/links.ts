// An Orca project linked to the one Azure DevOps project, and the team, the plugin works with there.
export interface Link {
  org: string
  projectId: string
  projectName: string
  teamId: string
  teamName: string
}

export interface LinkedOrcaProject {
  id: string
  name: string
  path: string
}

// What the focused workspace's git remote says, for a one-click link.
export interface LinkSuggestion {
  org: string
  projectName: string
  repo: string
}

export type LinkState =
  | { status: 'noWorkspace' }
  | { status: 'unlinked'; project: LinkedOrcaProject; suggestion: LinkSuggestion | null }
  | { status: 'linked'; project: LinkedOrcaProject; link: Link }

export interface LinkInput {
  orcaProjectId: string
  org: string
  projectId?: string
  projectName?: string
  teamId?: string
}
