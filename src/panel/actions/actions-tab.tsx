import {
  Box,
  Button,
  Callout,
  CodeView,
  Collapsible,
  Row,
  Select,
  Skeleton,
  Stack,
  Text,
  type OrcaNode,
  plugin,
  read,
  set,
} from "orca";
import {
  changesTitle,
  foundTitle,
  lastSetupLine,
  SETUP_LABELS,
  trustLabel,
} from "../../shared/action-flow";
import type { ActionFileRow, SetupOverview } from "../../shared/setup";
import { START_LABELS } from "../../shared/start-flow";
import { HandbackSection } from "./handback-section";
import { messageOf } from "../state";
import {
  busy,
  chooseProject,
  loadOverview,
  loadOverviewWhenNew,
  loadProjects,
  loadProjectsWhenNew,
  markSeen,
  notice,
  overviewKey,
  overviews,
  projects,
  reviewing,
  runSetup,
  shownProject,
  startReview,
  trustReviewed,
  type Review,
} from "./setup-state";

const FOLDER = {
  project: ".github/ado-actions",
  user: "~/.orca-azure-devops/actions",
} as const;

async function showWorkspace(workspaceId: string): Promise<void> {
  try {
    await plugin.request("work.openWorkspace", { workspaceId });
  } catch (error) {
    set(notice, { tone: "danger", text: messageOf(error) });
  }
}

function Notice(): OrcaNode {
  const shown = read(notice);
  if (!shown) return null;
  const { show } = shown;
  return (
    <Callout tone={shown.tone}>
      <Stack gap="xs">
        <Text size="sm">{shown.text}</Text>
        {show ? (
          <Row gap="sm">
            <Button
              size="sm"
              variant="ghost"
              onPress={() => showWorkspace(show.id)}
            >
              {START_LABELS.show}
            </Button>
          </Row>
        ) : null}
      </Stack>
    </Callout>
  );
}

function Changes({
  org,
  overview,
  off,
}: {
  org: string;
  overview: SetupOverview;
  off: boolean;
}): OrcaNode {
  const { changes, project } = overview;
  if (changes.length === 0) return null;
  return (
    <Callout tone="warning" title={changesTitle(changes.length)}>
      <Stack gap="sm">
        <Stack gap="xs">
          {changes.map((change, index) => (
            <Text key={`${index}`} size="sm">
              {change.text}
            </Text>
          ))}
        </Stack>
        <Row gap="sm" wrap>
          <Button
            size="sm"
            disabled={off || overview.blocked !== null}
            onPress={() => runSetup(org, project.id, true)}
          >
            {SETUP_LABELS.update}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={off}
            onPress={() => markSeen(org, project.id)}
          >
            {SETUP_LABELS.markSeen}
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

function FileRow({
  org,
  projectId,
  row,
  off,
}: {
  org: string;
  projectId: string;
  row: ActionFileRow;
  off: boolean;
}): OrcaNode {
  const trust = trustLabel(row.trust);
  const where = `${FOLDER[row.source]}/${row.file}`;
  return (
    <Row gap="sm" align="center" justify="between" wrap>
      <Box grow shrink minWidth={0}>
        <Stack gap="xs">
          <Text weight="semibold" size="sm">
            {row.title ?? row.file}
          </Text>
          <Text size="sm" muted>
            {row.on ? `${where} · on ${row.on}` : where}
          </Text>
          {row.problem ? (
            <Text size="sm" tone="danger">
              {row.problem}
            </Text>
          ) : null}
          {trust ? (
            <Text size="sm" tone="warning">
              {trust}
            </Text>
          ) : null}
        </Stack>
      </Box>
      {trust ? (
        <Button
          size="xs"
          variant="outline"
          disabled={off}
          onPress={() => startReview(org, projectId, row)}
        >
          {SETUP_LABELS.reviewTrust}
        </Button>
      ) : null}
    </Row>
  );
}

function Reviewing({
  org,
  projectId,
  review,
  off,
}: {
  org: string;
  projectId: string;
  review: Review;
  off: boolean;
}): OrcaNode {
  return (
    <Callout tone="warning" title={review.row.title ?? review.row.file}>
      <Stack gap="sm">
        <CodeView
          code={review.file.text}
          language="markdown"
          label={`${FOLDER[review.file.source]}/${review.file.file}`}
          wrap
          maxHeight="lg"
        />
        <Text size="sm" muted>
          {SETUP_LABELS.trustNote}
        </Text>
        <Row gap="sm">
          <Button
            size="sm"
            disabled={off}
            onPress={() => trustReviewed(org, projectId, review)}
          >
            {SETUP_LABELS.trust}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={off}
            onPress={() => set(reviewing, null)}
          >
            {SETUP_LABELS.cancel}
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

function Found({ overview }: { overview: SetupOverview }): OrcaNode {
  const { found, instructions } = overview;
  return (
    <Collapsible title={foundTitle(found.length)}>
      <Stack gap="xs">
        {found.map((each) => (
          <Text
            key={`${each.kind}:${each.cli}:${each.where}:${each.name}`}
            size="sm"
          >
            {`${each.name} · ${each.cli} ${each.kind} · ${each.file}${each.description ? ` · ${each.description}` : ""}`}
          </Text>
        ))}
        {instructions.length > 0 ? (
          <Text size="sm" muted>
            {`${SETUP_LABELS.instructions}: ${instructions.join(", ")}`}
          </Text>
        ) : null}
      </Stack>
    </Collapsible>
  );
}

function Overview({
  org,
  overview,
}: {
  org: string;
  overview: SetupOverview;
}): OrcaNode {
  const off = read(busy);
  const projectId = overview.project.id;
  const review = read(reviewing);
  return (
    <Stack gap="md">
      <Notice />
      {overview.blocked ? (
        <Callout tone="warning">{overview.blocked}</Callout>
      ) : null}
      <Changes org={org} overview={overview} off={off} />
      <HandbackSection
        target={{ kind: "project", org, projectId }}
        disabled={off}
        onPublished={() => loadOverview(org, projectId)}
      />
      <Stack gap="xs">
        <Row gap="sm" align="center" wrap>
          <Button
            size="sm"
            disabled={off || overview.blocked !== null}
            onPress={() => runSetup(org, projectId, false)}
          >
            {SETUP_LABELS.run}
          </Button>
        </Row>
        <Text size="sm" muted>
          {SETUP_LABELS.runHint}
        </Text>
        <Text size="sm" muted>
          {lastSetupLine(overview.baselineAt)}
        </Text>
      </Stack>
      {review ? (
        <Reviewing org={org} projectId={projectId} review={review} off={off} />
      ) : null}
      <Stack gap="sm">
        <Text weight="semibold">{SETUP_LABELS.files}</Text>
        {overview.actions.length === 0 ? (
          <Text size="sm" muted>
            {SETUP_LABELS.noFiles}
          </Text>
        ) : (
          overview.actions.map((row) => (
            <FileRow
              key={`${row.source}:${row.file}`}
              org={org}
              projectId={projectId}
              row={row}
              off={off}
            />
          ))
        )}
      </Stack>
      {overview.adoNote ? (
        <Text size="sm" muted>
          {overview.adoNote}
        </Text>
      ) : null}
      <Found overview={overview} />
    </Stack>
  );
}

function Failed({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}): OrcaNode {
  return (
    <Callout tone="danger">
      <Stack gap="xs">
        <Text size="sm">{message}</Text>
        <Row gap="sm">
          <Button size="sm" variant="ghost" onPress={retry}>
            Try again
          </Button>
        </Row>
      </Stack>
    </Callout>
  );
}

/** Each Orca project's action files, what changed since setup last ran, and the setup agent's proposals. */
export function ActionsTab({ org }: { org: string }): OrcaNode {
  loadProjectsWhenNew(org);
  const listed = read(projects)[org];
  if (!listed || listed.status === "loading") return <Skeleton lines={3} />;
  if (listed.status === "failed")
    return <Failed message={listed.message} retry={() => loadProjects(org)} />;
  const project = shownProject(listed.value);
  if (!project)
    return <Callout tone="neutral">{SETUP_LABELS.noProjects}</Callout>;
  loadOverviewWhenNew(org, project.projectId);
  const loaded = read(overviews)[overviewKey(org, project.projectId)];
  return (
    <Stack gap="md">
      <Row gap="sm" align="center" justify="between">
        {listed.value.length > 1 ? (
          <Select
            label={SETUP_LABELS.project}
            labelHidden
            value={project.projectId}
            options={listed.value.map((each) => ({
              value: each.projectId,
              label: each.name,
            }))}
            onChange={chooseProject}
          />
        ) : (
          <Text weight="semibold">{project.name}</Text>
        )}
        <Button
          size="xs"
          variant="ghost"
          disabled={read(busy)}
          onPress={() => loadOverview(org, project.projectId)}
        >
          Refresh
        </Button>
      </Row>
      {!loaded || loaded.status === "loading" ? (
        <Skeleton lines={4} />
      ) : loaded.status === "failed" ? (
        <Failed
          message={loaded.message}
          retry={() => loadOverview(org, project.projectId)}
        />
      ) : (
        <Overview org={org} overview={loaded.value} />
      )}
    </Stack>
  );
}
