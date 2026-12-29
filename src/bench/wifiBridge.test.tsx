// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { WifiBridgePanel, bridgeView, fromCli, hasBridge, needsBridge, signalText, type WifiStatus } from './WifiBridge'

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})
afterEach(cleanup)

// As a BenchPod v4 on firmware 4.2.8 answers wifi_status.
const connected: WifiStatus = {
  state: 'connected',
  ssid: 'lab',
  via: 'wifi-bridge',
  bridge: { mac: 'ec:c9:ff:00:00:01', fw: '0.1.9', paired: true, genuine: true, problem: null, rssi_dbm: -51, channel: 6 },
}
const with_ = (s: Partial<WifiStatus>, b: Partial<NonNullable<WifiStatus['bridge']>> = {}): WifiStatus => ({ ...connected, ...s, bridge: { ...connected.bridge, ...b } })

function show(status: WifiStatus | null, props: Partial<Parameters<typeof WifiBridgePanel>[0]> = {}) {
  const onRestart = vi.fn(async (): Promise<string | undefined> => undefined)
  const onReset = vi.fn(async (): Promise<string | undefined> => undefined)
  render(
    <MantineProvider env="test">
      <WifiBridgePanel status={status} onRestart={onRestart} onReset={onReset} {...props} />
    </MantineProvider>,
  )
  return { onRestart, onReset }
}

describe('bridgeView', () => {
  it.each([
    ['joining', 'Joining'],
    ['unconfigured', 'No network yet'],
    ['auth-failed', 'Password refused'],
    ['no-ap', 'Network not found'],
    ['wait-pod', 'Waiting for the pod'],
  ])('%s', (state, label) => expect(bridgeView(with_({ state })).label).toBe(label))

  it('puts a foreign or unverified bridge before its Wi-Fi state', () => {
    expect(bridgeView(with_({ state: 'unconfigured' }, { paired: false })).label).toBe('Not paired')
    expect(bridgeView(with_({ state: 'unconfigured' }, { genuine: false })).problem?.text).toContain('certificate')
  })

  it('rates the signal', () => {
    expect([signalText(-51), signalText(-65), signalText(-80), signalText(null)]).toEqual(['-51 dBm (good)', '-65 dBm (fair)', '-80 dBm (weak)', undefined])
  })
})

describe('fromCli', () => {
  it('knows no bridge from a failure', () => {
    expect(needsBridge(fromCli({ mode: 'none', state: 'absent' }))).toBe(true)
    expect(fromCli({ mode: 'pod', state: 'connected', bridge_mode: 'generic' })?.bridge?.mode).toBe('generic')
    expect([fromCli(undefined), fromCli({ mode: 'standalone' })]).toEqual([undefined, undefined])
  })
})

describe('WifiBridgePanel', () => {
  it('shows how the bridge is set up', () => {
    show(connected)
    const t = screen.getByTestId('wifi-bridge').textContent
    for (const s of ['Connected', 'Managed by this pod', 'lab · -51 dBm (good) · channel 6', '0.1.9', 'Genuine']) expect(t).toContain(s)
    expect(screen.queryByTestId('wifi-bridge-problem')).toBeNull()
  })

  it('says when a pod without Wi-Fi has no bridge, and is silent on a pod with built-in Wi-Fi', () => {
    expect([hasBridge(connected), needsBridge({ state: 'absent' }), needsBridge({ state: 'connected' })]).toEqual([true, true, false])
    show({ state: 'absent' })
    expect(screen.getByText('None found')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull()
    cleanup()
    show({ state: 'connected', ssid: 'lab' })
    expect(screen.queryByTestId('wifi-bridge')).toBeNull()
  })

  it('resets only after a yes, and says how to get back', async () => {
    const { onReset } = show(connected)
    fireEvent.click(screen.getByRole('button', { name: 'Reset…' }))
    expect((await screen.findByRole('dialog')).textContent).toContain('goes offline until you set up Wi-Fi again')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onReset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reset…' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }))
    expect((await screen.findByRole('status')).textContent).toContain('The bridge is reset')
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('shows a refusal instead of a success', async () => {
    show(connected, { onRestart: async () => 'the pod is busy' })
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restart' }))
    await waitFor(() => expect(screen.getByText('the pod is busy')).toBeTruthy())
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the mode and switches it after a warning', async () => {
    const onSetMode = vi.fn(async (): Promise<string | undefined> => undefined)
    show(with_({}, { mode: 'generic' }), { onSetMode })
    expect(screen.getByTestId('wifi-bridge').textContent).toContain('Generic: every device on its Ethernet port')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to BenchPod…' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('other devices on the same switch lose their network')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch' }))
    await waitFor(() => expect(onSetMode).toHaveBeenCalledWith('pod'))
  })

  it('offers no switch for a bridge that reports no mode', () => {
    show(connected, { onSetMode: async () => undefined })
    expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull()
  })

  it('says when phone setup is open', () =>
    expect(bridgeView(with_({ state: 'unconfigured' }, { setup: true })).label).toBe('Phone setup open'))

  it('drops the restart note once the pod reports again', async () => {
    const props = { onRestart: async () => undefined, onReset: async () => undefined }
    const ui = (s: WifiStatus) => (
      <MantineProvider env="test">
        <WifiBridgePanel status={s} {...props} />
      </MantineProvider>
    )
    const { rerender } = render(ui(connected))
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restart' }))
    expect((await screen.findByRole('status')).textContent).toContain('restarting')
    rerender(ui({ ...connected }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it('changes nothing while the pod is offline', () => {
    show(connected, { stale: true, disabledReason: 'Pod is offline' })
    expect(screen.getByText('Last seen: Connected')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Reset…' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
