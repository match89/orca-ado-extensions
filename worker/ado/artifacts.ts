import type { ArtifactSummary } from '../../src/shared/tests'
import { MALFORMED } from '../messages'
import type { AdoHttp } from './http'
import { rawOf } from './http'
import { expectList, expectText, shaped } from './shape'

export interface BuildArtifact extends ArtifactSummary {
  downloadUrl: string | null
  /** File container id and its root folder, for reading single files of a classic (container) artifact. */
  container: { id: number; root: string } | null
}

export interface ContainerItem {
  path: string
  size: number
}

interface RawArtifact {
  name?: unknown
  resource?: { type?: unknown; data?: unknown; downloadUrl?: unknown; properties?: Record<string, unknown> }
}

export async function listArtifacts(http: AdoHttp, org: string, projectId: string, buildId: number, signal?: AbortSignal): Promise<BuildArtifact[]> {
  const { data } = await http.json<{ value: RawArtifact[] }>({ org, project: projectId, path: `/_apis/build/builds/${buildId}/artifacts`, signal })
  return shaped(() => expectList<RawArtifact>(data.value).map(artifactOf), MALFORMED.artifact)
}

function artifactOf(raw: RawArtifact): BuildArtifact {
  const name = expectText(raw.name)
  const type = typeof raw.resource?.type === 'string' ? raw.resource.type : ''
  const downloadUrl = typeof raw.resource?.downloadUrl === 'string' && raw.resource.downloadUrl.startsWith('https://') ? raw.resource.downloadUrl : null
  const container = type === 'Container' ? containerOf(raw.resource?.data) : null
  const size = Number(raw.resource?.properties?.artifactsize)
  return {
    name,
    kind: type === 'Container' ? 'container' : type === 'PipelineArtifact' ? 'pipeline' : 'other',
    size: Number.isSafeInteger(size) && size >= 0 ? size : null,
    canDownload: downloadUrl !== null,
    downloadUrl,
    container
  }
}

// "#/73540188/drop" → container 73540188, root folder "drop".
function containerOf(data: unknown): { id: number; root: string } | null {
  if (typeof data !== 'string') return null
  const match = /^#\/(\d+)\/(.+)$/.exec(data)
  return match ? { id: Number(match[1]), root: match[2]! } : null
}

interface RawItem {
  itemType?: unknown
  path?: unknown
  fileLength?: unknown
}

export async function containerFiles(
  http: AdoHttp,
  org: string,
  projectId: string,
  container: { id: number; root: string },
  signal?: AbortSignal
): Promise<ContainerItem[]> {
  const { data } = await http.json<{ value: RawItem[] }>({
    org,
    path: `/_apis/resources/Containers/${container.id}`,
    query: { itemPath: container.root, isShallow: false, scope: projectId },
    apiVersion: '7.1-preview.4',
    signal
  })
  return shaped(
    () =>
      expectList<RawItem>(data.value)
        .filter(item => item.itemType === 'file')
        .map(item => ({ path: expectText(item.path), size: typeof item.fileLength === 'number' ? item.fileLength : 0 })),
    MALFORMED.artifact
  )
}

export function containerFile(http: AdoHttp, org: string, projectId: string, containerId: number, path: string, signal?: AbortSignal): Promise<Response> {
  return rawOf(http)({
    org,
    path: `/_apis/resources/Containers/${containerId}`,
    query: { itemPath: path, scope: projectId, $format: 'OctetStream' },
    apiVersion: '7.1-preview.4',
    signal
  })
}

export function artifactZip(http: AdoHttp, org: string, artifact: BuildArtifact, signal?: AbortSignal): Promise<Response> {
  if (!artifact.downloadUrl) throw new TypeError('artifact without a download URL')
  return rawOf(http)({ org, path: '', url: artifact.downloadUrl, accept: 'application/zip', signal })
}

export function buildLogsZip(http: AdoHttp, org: string, projectId: string, buildId: number, signal?: AbortSignal): Promise<Response> {
  return rawOf(http)({ org, project: projectId, path: `/_apis/build/builds/${buildId}/logs`, query: { $format: 'zip' }, accept: 'application/zip', signal })
}
