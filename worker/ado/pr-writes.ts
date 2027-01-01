import type { PrKey } from '../../src/shared/prs'
import type { AdoHttp } from './http'
import type { RawPullRequest } from './pullrequests'

/** The Git Repositories security namespace and its PullRequestBypassPolicy bit. */
const GIT_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'
const BYPASS_PR_POLICY = 32768
const HEADS = 'refs/heads/'

/** Changes a pull request; the answer is the pull request as Azure DevOps has it after the change. */
export async function updatePullRequest(http: AdoHttp, org: string, key: PrKey, body: Record<string, unknown>): Promise<RawPullRequest> {
  const { data } = await http.json<RawPullRequest>({
    org,
    project: key.projectId,
    method: 'PATCH',
    path: `/_apis/git/repositories/${encodeURIComponent(key.repoId)}/pullrequests/${key.prId}`,
    body
  })
  return data
}

/**
 * Runs a policy evaluation again; for a build policy Azure DevOps queues a new build (cancelling a running one).
 * The documented request has no body.
 */
export async function requeueEvaluation(http: AdoHttp, org: string, projectId: string, evaluationId: string): Promise<void> {
  await http.json({
    org,
    project: projectId,
    method: 'PATCH',
    path: `/_apis/policy/evaluations/${encodeURIComponent(evaluationId)}`,
    apiVersion: '7.1-preview.1'
  })
}

/**
 * The security token of a branch: each name part is its UTF-16LE bytes in hex, slashes kept,
 * so "users/ada" becomes "refs/heads/75007300650072007300/610064006100/" after the repo.
 */
export function branchToken(projectId: string, repoId: string, ref: string): string | null {
  if (!ref.startsWith(HEADS) || ref.length === HEADS.length) return null
  const parts = ref.slice(HEADS.length).split('/').map(hexUtf16Le)
  return `repoV2/${projectId}/${repoId}/${HEADS}${parts.join('/')}/`
}

function hexUtf16Le(text: string): string {
  let out = ''
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index)
    out += (unit & 0xff).toString(16).padStart(2, '0') + (unit >> 8).toString(16).padStart(2, '0')
  }
  return out
}

/** True only when Azure DevOps answers that you may bypass the branch's pull request policies; false on any doubt. */
export async function canBypassPolicy(http: AdoHttp, org: string, projectId: string, repoId: string, targetRef: string): Promise<boolean> {
  const tokens = branchToken(projectId, repoId, targetRef)
  if (tokens === null) return false
  try {
    const { data } = await http.json<{ value?: unknown }>({
      org,
      path: `/_apis/permissions/${GIT_NAMESPACE}/${BYPASS_PR_POLICY}`,
      query: { tokens, alwaysAllowAdministrators: false }
    })
    return Array.isArray(data?.value) && data.value.length === 1 && data.value[0] === true
  } catch {
    return false
  }
}
