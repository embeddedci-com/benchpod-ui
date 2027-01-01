import { useState } from 'react'
import { Alert, Button, Group, SegmentedControl, Stack, Text, Tooltip } from '@mantine/core'
import { TerminalText } from '../results/ResultView'
import { HelpTip } from '../help/HelpTip'

/** The pod's recent log and, after a crash, the log from before it ("" without). */
export type PodLogs = { log: string; previous?: string }

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The Log section of a pod's settings: read it, look at it, save it. `read` rejects with the message to show. */
export function PodLog({ read, podName, disabledReason }: { read: () => Promise<PodLogs>; podName?: string; disabledReason?: string }) {
  const [logs, setLogs] = useState<PodLogs | null>(null)
  const [boot, setBoot] = useState<'this' | 'previous'>('this')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const text = logs ? (boot === 'previous' ? logs.previous : logs.log) || '' : ''

  const show = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const l = await read()
      setLogs(l)
      if (!l.previous) setBoot('this')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Tooltip label={disabledReason} disabled={!disabledReason} withArrow events={{ hover: true, focus: true, touch: true }}>
          <span tabIndex={disabledReason ? 0 : undefined}>
            <Button size="xs" variant="light" onClick={() => void show()} loading={busy} disabled={!!disabledReason}>
              {logs ? 'Refresh log' : 'Show log'}
            </Button>
          </span>
        </Tooltip>
        {logs ? (
          <Button size="xs" variant="light" disabled={!text} onClick={() => download(`${podName || 'benchpod'}${boot === 'previous' ? '-before-crash' : ''}.log`, text)}>
            Download
          </Button>
        ) : null}
        {logs?.previous ? (
          <SegmentedControl
            size="xs"
            aria-label="Which log"
            value={boot}
            onChange={(v) => setBoot(v as 'this' | 'previous')}
            data={[
              { value: 'this', label: 'Since the last start' },
              { value: 'previous', label: 'Before the crash' },
            ]}
          />
        ) : null}
        <HelpTip label="log" docs="/docs/benchpod-troubleshooting#pod-log">
          What the pod logged recently, for a support question. It has IP addresses and the device ID, but no Wi-Fi
          names, passwords or keys.
        </HelpTip>
      </Group>
      {error ? (
        <Alert color="red" variant="light" p="xs">
          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
            {error}
          </Text>
        </Alert>
      ) : null}
      {logs ? <TerminalText text={text} maxHeight={320} /> : null}
    </Stack>
  )
}
