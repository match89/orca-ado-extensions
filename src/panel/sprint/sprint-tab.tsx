import { Badge, Box, Button, Callout, EmptyState, IconButton, List, ListItem, read, Row, Select, Skeleton, Stack, Text, type OrcaNode } from 'orca'
import type { Sprint, SprintItem } from '../../shared/sprints'
import type { OrgStatus } from '../../shared/types'
import { cutLabel } from '../label'
import { LoadFailure } from '../snapshot-parts'
import { ItemDetails, openDetails } from '../work/item-details'
import { cutTitle, typeIcon } from '../work/plan'
import { openItem } from '../work/state'
import { dateRange, planSprint, type SprintGroup } from './plan'
import { chooseProject, chooseSprint, chooseTeam, chosenSprint, currentSprint, items, itemsLoad, notice, openSprintBoard, projects, refreshSprint, resetTarget, sprints, sprintsLoad, sprintTargets, targetOf, teams } from './state'

const TIME_FRAME: Record<Sprint['timeFrame'], string> = { past: 'Past', current: 'Current', future: 'Upcoming' }

function sprintLabel(sprint: Sprint): string {
  return cutLabel(sprint.timeFrame === 'current' ? `${sprint.name} (current)` : sprint.name)
}

function Pickers({ org }: { org: OrgStatus }): OrcaNode {
  const target = targetOf(org)
  const projectList = read(projects)
  const teamList = read(teams)
  const remembered = read(sprintTargets)[org.org] !== undefined
  const active = currentSprint()
  const sprintList = read(sprints)
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" wrap>
        {projectList.length > 0 && target ? (
          <Select
            label="Project"
            labelHidden
            value={target.projectId}
            options={projectList.map(project => ({ value: project.id, label: cutLabel(project.name) }))}
            onChange={value => void chooseProject(org, value)}
          />
        ) : null}
        {teamList.length > 0 && target ? (
          <Select
            label="Team"
            labelHidden
            value={target.teamId}
            options={teamList.map(team => ({ value: team.id, label: cutLabel(team.name) }))}
            onChange={value => chooseTeam(org, value)}
          />
        ) : null}
        {remembered && org.boards ? (
          <Button size="xs" variant="ghost" tooltip={`Back to ${org.boards.teamName}`} onPress={() => resetTarget(org)}>
            Reset team
          </Button>
        ) : null}
      </Row>
      <Row gap="xs" align="center" justify="between">
        {active ? (
          <Select
            label="Sprint"
            labelHidden
            value={active.id}
            options={sprintList.map(sprint => ({ value: sprint.id, label: sprintLabel(sprint) }))}
            onChange={value => chooseSprint(org, value)}
          />
        ) : (
          <Text size="sm" muted>
            No sprints
          </Text>
        )}
        <Row gap="none">
          <IconButton icon="open-external" label="Open board" variant="ghost" size="xs" onPress={() => void openSprintBoard(org)} />
          <IconButton icon="refresh" label="Refresh" variant="ghost" size="xs" onPress={() => refreshSprint(org)} />
        </Row>
      </Row>
      {active ? (
        <Row gap="xs" align="center">
          <Badge tone={active.timeFrame === 'current' ? 'accent' : 'neutral'}>{TIME_FRAME[active.timeFrame]}</Badge>
          <Text size="xs" muted>
            {dateRange(active)}
          </Text>
        </Row>
      ) : null}
    </Stack>
  )
}

function ItemRow({ org, item, nested }: { org: string; item: SprintItem; nested?: boolean }): OrcaNode {
  const meta = [`#${item.id}`, item.type, nested ? item.state : null, item.assignedTo ?? 'Unassigned'].filter(Boolean).join(' · ')
  return (
    <Box border={!nested} radius="md" padding="xs" gap="none">
      <List label={`${item.type} #${item.id}`}>
        <ListItem title={cutTitle(item.title)} description={meta} icon={typeIcon(item.type)} onPress={() => openDetails(org, item.id)} />
      </List>
    </Box>
  )
}

function Groups({ org, groups }: { org: string; groups: SprintGroup[] }): OrcaNode {
  return (
    <Stack gap="md">
      {groups.map(group => (
        <Stack key={group.state} gap="xs">
          <Text size="sm" weight="semibold">{`${group.state || 'No state'} · ${group.rows.length}`}</Text>
          {group.rows.map(row => (
            <Stack key={row.item.id} gap="none">
              <ItemRow org={org} item={row.item} />
              {row.children.length > 0 ? (
                <Box paddingX="md" gap="none">
                  {row.children.map(child => (
                    <ItemRow key={child.id} org={org} item={child} nested />
                  ))}
                </Box>
              ) : null}
            </Stack>
          ))}
        </Stack>
      ))}
    </Stack>
  )
}

function Body({ org }: { org: OrgStatus }): OrcaNode {
  const sprintStatus = read(sprintsLoad)
  if (sprintStatus.status === 'failed') return <LoadFailure message={sprintStatus.message} onRetry={() => refreshSprint(org)} />
  if (sprintStatus.status !== 'ready') return <Skeleton lines={3} label="Loading sprints" />
  if (read(sprints).length === 0) return <EmptyState title="No sprints" description="This team has no sprints selected in Azure DevOps." />
  const status = read(itemsLoad)
  const loaded = read(items)
  if (status.status === 'failed') return <Callout tone="danger">{status.message}</Callout>
  if (!loaded) return <Skeleton lines={3} label="Loading sprint items" />
  if (loaded.items.length === 0) return <EmptyState title="Nothing in this sprint" />
  return (
    <Stack gap="sm">
      <Groups org={org.org} groups={planSprint(loaded.items)} />
      {loaded.truncated ? (
        <Text size="sm" muted>
          Showing the first items only. Open the sprint in Azure DevOps to see the rest.
        </Text>
      ) : null}
    </Stack>
  )
}

export function SprintTab({ org }: { org: OrgStatus }): OrcaNode {
  const open = read(openItem)
  if (open?.org === org.org) return <ItemDetails org={org.org} />
  if (!targetOf(org)) {
    return <EmptyState title="Choose a team" description="Open the organization's settings to pick a boards project and team." />
  }
  read(chosenSprint)
  return (
    <Stack gap="md">
      <Pickers org={org} />
      {read(notice) ? <Callout tone="danger">{read(notice)}</Callout> : null}
      <Body org={org} />
    </Stack>
  )
}
