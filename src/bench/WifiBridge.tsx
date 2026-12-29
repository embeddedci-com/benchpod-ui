import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Badge, Button, Code, Group, Modal, Stack, Table, Text } from '@mantine/core'
import { HelpTip } from '../help/HelpTip'

// The Wi-Fi bridge on a pod's Ethernet port, for the Configuration page of both apps: how it is set
// up, what is wrong, and restart, reset and a way to change the network. It shows the pod's
// `wifi_status` reply; the host reads that and sends the commands (the web app through
// embeddedci.com, the desktop app with the benchpod CLI).

/** The pod's `wifi_status` data, the fields used here. `via` and `bridge` only with a bridge. */
export type WifiStatus = {
  state?: string
  ssid?: string
  via?: string
  rssi_dbm?: number | null
  bridge?: {
    mac?: string
    fw?: string
    paired?: boolean
    genuine?: boolean
    problem?: string | null
    rssi_dbm?: number | null
    channel?: number | null
    /** Bridge firmware 0.1.10 with pod firmware 4.2.9: whose traffic it carries. Left out by older ones. */
    mode?: string
    /** Its phone setup is open. */
    setup?: boolean
  }
}

export type BridgeMode = 'pod' | 'generic'
export const BRIDGE_MODES: Record<BridgeMode, { name: string; what: string }> = {
  pod: { name: 'BenchPod', what: "only this pod's traffic" },
  generic: { name: 'Generic', what: 'every device on its Ethernet port' },
}

/** `benchpod wifi-bridge status --json` (CLI 0.12.6), the same facts in the CLI's own shape. */
export type CliBridgeStatus = {
  mode?: string
  state?: string
  ssid?: string
  rssi_dbm?: number | null
  channel?: number | null
  mac?: string
  version?: string
  paired?: boolean
  genuine?: boolean
  problem?: string
  bridge_mode?: string
  setup?: boolean
}

/** The CLI's answer as the pod's. undefined for anything else (an older CLI prints an error). */
export function fromCli(c: CliBridgeStatus | null | undefined): WifiStatus | undefined {
  if (c?.mode === 'none') return { state: c.state }
  if (c?.mode !== 'pod') return undefined
  const { rssi_dbm, channel, mac, paired, genuine, problem, setup } = c
  return { state: c.state, ssid: c.ssid, via: 'wifi-bridge', bridge: { mac, fw: c.version, paired, genuine, problem, rssi_dbm, channel, mode: c.bridge_mode, setup } }
}

export type BridgeProblem = { text: string; command?: string }
export type BridgeView = {
  label: string
  color: 'green' | 'blue' | 'orange' | 'red' | 'gray'
  problem?: BridgeProblem
}

/** The pod reaches Wi-Fi through a bridge it manages. */
export const hasBridge = (s: WifiStatus | null | undefined): boolean => s?.via === 'wifi-bridge' && !!s.bridge

/** The pod has no Wi-Fi of its own (BenchPod v4), so a missing bridge is worth a line. */
export const needsBridge = (s: WifiStatus | null | undefined): boolean => !hasBridge(s) && s?.state === 'absent'

const JOIN = 'benchpod setup --ssid "<network>"'

/** What the bridge is doing, and what to do about it. */
export function bridgeView(s: WifiStatus): BridgeView {
  const b = s.bridge ?? {}
  // These two come first: without them the pod does not give the bridge a network at all.
  if (b.paired === false)
    return { label: 'Not paired', color: 'orange', problem: { text: b.problem || 'The bridge belongs to another BenchPod. Press PAIR on the bridge once to use it with this one.' } }
  if (b.genuine === false)
    return {
      label: 'Not verified',
      color: 'red',
      problem: { text: 'The bridge has no valid certificate, so the pod does not give it your Wi-Fi password. Contact EmbeddedCI for a new certificate.' },
    }
  if (b.setup) return { label: 'Phone setup open', color: 'blue' }
  switch (s.state) {
    case 'connected':
      return { label: 'Connected', color: 'green', ...(b.problem ? { problem: { text: b.problem } } : {}) }
    case 'joining':
      return { label: 'Joining', color: 'blue' }
    case 'unconfigured':
      return { label: 'No network yet', color: 'orange', problem: { text: 'Choose a Wi-Fi network for the bridge.', command: JOIN } }
    case 'auth-failed':
      return { label: 'Password refused', color: 'red', problem: { text: `"${s.ssid || 'The network'}" refused the password. Enter it again.`, command: JOIN } }
    case 'no-ap':
      return {
        label: 'Network not found',
        color: 'red',
        problem: { text: `The bridge does not see "${s.ssid || 'the network'}". It needs a 2.4 GHz network in range.`, command: 'benchpod scan-wifi' },
      }
    case 'wait-pod':
      return { label: 'Waiting for the pod', color: 'gray' }
    default:
      return { label: s.state || 'Unknown', color: 'gray', ...(b.problem ? { problem: { text: b.problem } } : {}) }
  }
}

/** "-51 dBm (good)". Thresholds for 2.4 GHz: a link below -72 dBm starts to lose frames. */
export function signalText(rssi: number | null | undefined): string | undefined {
  if (typeof rssi !== 'number') return undefined
  return `${rssi} dBm (${rssi >= -60 ? 'good' : rssi >= -72 ? 'fair' : 'weak'})`
}

function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <Table.Tr>
      <Table.Th w={150} fw={500} style={{ verticalAlign: 'top' }}>
        {label} {help ? <HelpTip label={label}>{help}</HelpTip> : null}
      </Table.Th>
      <Table.Td>{children}</Table.Td>
    </Table.Tr>
  )
}

type Action = 'restart' | 'reset' | BridgeMode

const CONFIRM: Record<Action, { title: string; button: string; body: string }> = {
  restart: {
    title: 'Restart the Wi-Fi bridge?',
    button: 'Restart',
    body: 'If the pod is only online through the bridge, it is offline for about 20 seconds.',
  },
  generic: {
    title: 'Switch the bridge to Generic?',
    button: 'Switch',
    body: 'It then serves every device on its Ethernet port, this pod included. It keeps its Wi-Fi network and restarts, so the pod can be offline for about 20 seconds.',
  },
  pod: {
    title: 'Switch the bridge to BenchPod?',
    button: 'Switch',
    body: 'It then carries only the traffic of this pod: other devices on the same switch lose their network. It keeps its Wi-Fi network and restarts, so the pod can be offline for about 20 seconds.',
  },
  reset: {
    title: 'Reset the Wi-Fi bridge?',
    button: 'Reset',
    body: 'The bridge forgets its Wi-Fi network and pairs with this pod again. If the pod is only online through the bridge, it goes offline until you set up Wi-Fi again over its USB cable. The bridge keeps its firmware and certificate.',
  },
}

export function WifiBridgePanel({
  status,
  onRestart,
  onReset,
  onSetMode,
  onChangeNetwork,
  disabledReason,
  stale,
}: {
  /** The pod's last wifi_status reply; null while it is not known. */
  status: WifiStatus | null
  /** Sends the command. Resolves to an error text, or undefined when the pod took it. */
  onRestart: () => Promise<string | undefined>
  onReset: () => Promise<string | undefined>
  /** Left out, or a bridge that reports no mode: the mode is shown but cannot be switched. */
  onSetMode?: (mode: BridgeMode) => Promise<string | undefined>
  /** Opens the host's own way to set Wi-Fi. Left out: no button. */
  onChangeNetwork?: () => void
  /** Why nothing can be changed now (pod offline, no permission). */
  disabledReason?: string
  /** The pod is offline: the status is the last one it gave. */
  stale?: boolean
}) {
  const [ask, setAsk] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState<Action | null>(null)
  // A newer status says more than "is restarting". After a reset the way back stays on the page.
  useEffect(() => setDone((d) => (d === 'reset' ? d : null)), [status])
  if (!status || (!hasBridge(status) && !needsBridge(status))) return null

  const run = async (a: Action) => {
    setBusy(true)
    setError(undefined)
    setDone(null)
    try {
      const e = await (a === 'restart' ? onRestart() : a === 'reset' ? onReset() : onSetMode!(a))
      if (e) setError(e)
      else setDone(a)
    } finally {
      setBusy(false)
      setAsk(null)
    }
  }

  const bridge = hasBridge(status) ? status.bridge! : null
  const view = bridge ? bridgeView(status) : null
  const signal = bridge ? signalText(bridge.rssi_dbm) : undefined
  const off = !!disabledReason || busy
  const mode = bridge?.mode === 'pod' || bridge?.mode === 'generic' ? bridge.mode : undefined
  const other: BridgeMode = mode === 'pod' ? 'generic' : 'pod'

  return (
    <Stack gap="xs" data-testid="wifi-bridge">
      <Group gap="xs">
        <Text fw={500} size="sm">
          Wi-Fi bridge{' '}
          <HelpTip label="Wi-Fi bridge" docs="/docs/benchpod-getting-started#wifi-bridge">
            A small box that puts a BenchPod v4 on Wi-Fi. This shows the bridge that this pod manages. A bridge that was set up by phone works on its
            own (standalone): the pod uses it like a network cable and cannot see it.
          </HelpTip>
        </Text>
        {view ? (
          <Badge color={stale ? 'gray' : view.color} variant="light">
            {stale ? `Last seen: ${view.label}` : view.label}
          </Badge>
        ) : (
          <Badge color="gray" variant="light">
            None found
          </Badge>
        )}
      </Group>
      {bridge ? (
        <Table fz="sm" withRowBorders={false} verticalSpacing={4} horizontalSpacing={0}>
          <Table.Tbody>
            <Row
              label="Mode"
              help="BenchPod: the bridge carries only this pod's traffic. Generic: a normal Ethernet to Wi-Fi bridge for every device on its port. It chooses once by itself, from what is on the cable."
            >
              {mode ? (
                <Group gap="xs">
                  <Text size="sm">
                    {BRIDGE_MODES[mode].name}: {BRIDGE_MODES[mode].what}
                  </Text>
                  {onSetMode ? (
                    <Button size="compact-xs" variant="light" disabled={off} onClick={() => setAsk(other)}>
                      Switch to {BRIDGE_MODES[other].name}…
                    </Button>
                  ) : null}
                </Group>
              ) : (
                'Managed by this pod'
              )}
            </Row>
            <Row label="Network">
              {status.ssid || 'None'}
              {signal && status.state === 'connected' ? ` · ${signal}` : ''}
              {bridge.channel && status.state === 'connected' ? ` · channel ${bridge.channel}` : ''}
            </Row>
            <Row label="Bridge firmware">{bridge.fw || 'Unknown'}</Row>
            <Row label="Bridge MAC">
              <Text span size="sm" ff="monospace">
                {bridge.mac || 'Unknown'}
              </Text>
            </Row>
            <Row label="Certificate" help="The pod gives your Wi-Fi password only to a bridge that proves it is an EmbeddedCI bridge.">
              {bridge.genuine === false ? 'Missing or not valid' : bridge.genuine ? 'Genuine EmbeddedCI bridge' : 'Not checked yet'}
            </Row>
          </Table.Tbody>
        </Table>
      ) : (
        <Text size="sm" c="dimmed">
          Not connected, without power, or set up by phone.{' '}
          <HelpTip label="no bridge found" docs="/docs/benchpod-getting-started#wifi-bridge">
            Connect the bridge to the pod&apos;s ETHERNET port, then plug in its power. If it is already connected, unplug its power and plug it back in.
          </HelpTip>
        </Text>
      )}
      {view?.problem && !stale ? (
        <Alert color={view.color} variant="light" p="xs" data-testid="wifi-bridge-problem">
          <Text size="sm">{view.problem.text}</Text>
          {view.problem.command ? (
            <Text size="sm" mt={4}>
              With the pod on USB: <Code>{view.problem.command}</Code>
            </Text>
          ) : null}
        </Alert>
      ) : null}
      {bridge ? (
        <Group gap="xs" title={disabledReason}>
          {onChangeNetwork ? (
            <Button size="xs" variant="light" onClick={onChangeNetwork}>
              Change network…
            </Button>
          ) : null}
          <Button size="xs" variant="light" disabled={off} onClick={() => setAsk('restart')}>
            Restart
          </Button>
          <Button size="xs" variant="subtle" color="red" disabled={off} onClick={() => setAsk('reset')}>
            Reset…
          </Button>
        </Group>
      ) : null}
      {error ? (
        <Alert color="red" variant="light" p="xs" withCloseButton onClose={() => setError(undefined)}>
          <Text size="sm">{error}</Text>
        </Alert>
      ) : null}
      {done ? (
        <Text size="sm" role="status">
          {done !== 'reset'
            ? 'The bridge is restarting.'
            : 'The bridge is reset. To put the pod back on Wi-Fi, connect it over USB and set up Wi-Fi again.'}
        </Text>
      ) : null}
      <Modal opened={!!ask} onClose={() => (busy ? undefined : setAsk(null))} title={ask ? CONFIRM[ask].title : ''} centered>
        {ask ? (
          <Stack gap="md">
            <Text size="sm">{CONFIRM[ask].body}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setAsk(null)} disabled={busy}>
                Cancel
              </Button>
              <Button color={ask === 'reset' ? 'red' : undefined} loading={busy} onClick={() => void run(ask)}>
                {CONFIRM[ask].button}
              </Button>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  )
}
