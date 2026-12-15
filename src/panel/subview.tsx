import { Button, Heading, Row, Stack, type OrcaNode } from 'orca'
import { IconActions, type ToolAction } from './toolbar'

export const BACK = '‹ Back'

interface SubviewHeaderProps {
  title: string
  onBack: () => unknown
  backDisabled?: boolean
  actions?: readonly ToolAction[]
  /** Muted lines under the title. */
  children?: OrcaNode
}

/** The top of every view opened over a tab or the panel: Back on the left, icon actions on the right, then the title. */
export function SubviewHeader({ title, onBack, backDisabled = false, actions = [], children }: SubviewHeaderProps): OrcaNode {
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Button variant="ghost" size="xs" disabled={backDisabled} onPress={onBack}>
          {BACK}
        </Button>
        <IconActions actions={actions} />
      </Row>
      <Heading level={2}>{title}</Heading>
      {children}
    </Stack>
  )
}
