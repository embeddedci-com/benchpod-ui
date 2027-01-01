// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { useEffect } from 'react'
import { benchData, benchError, confirmLines, createConfirmStore, useBenchCall, type BenchCall, type BenchResult, describeCall } from './benchCall'

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Harness({ onResult }: { onResult: (r: BenchResult) => void }) {
  const { call, dialog } = useBenchCall('/api/tool')
  useEffect(() => {
    void call('power_on', { supply: '5v' }).then(onResult)
  }, [call, onResult])
  return <MantineProvider>{dialog}</MantineProvider>
}

describe('useBenchCall', () => {
  it('asks before a risky call and sends it again with confirmed', async () => {
    const bodies: { confirmed: boolean }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string)
      bodies.push(b)
      return new Response(JSON.stringify(b.confirmed ? { text: '{"supply":"5v","on":true}', structured: { supply: '5v', on: true } } : { confirm: true }))
    }))
    const onResult = vi.fn()
    render(<Harness onResult={onResult} />)
    fireEvent.click(await screen.findByText('Run it'))
    await waitFor(() => expect(onResult).toHaveBeenCalled())
    expect(bodies.map((b) => b.confirmed)).toEqual([false, true])
    expect(benchData(onResult.mock.calls[0][0])).toEqual({ supply: '5v', on: true })
  })

  it('a no is a declined result, not an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ confirm: true }))))
    const onResult = vi.fn()
    render(<Harness onResult={onResult} />)
    fireEvent.click(await screen.findByText('Cancel'))
    await waitFor(() => expect(onResult).toHaveBeenCalled())
    const r = onResult.mock.calls[0][0] as BenchResult
    expect(r.declined).toBe(true)
    expect(benchError(r)).toBeUndefined()
  })
})

describe('confirmLines', () => {
  it('shows addresses in hex, bytes as hex, and nothing cut short', () => {
    const long = 'ab'.repeat(80)
    expect(confirmLines({ addr: 66, write_hex: long, read: 2, data: [1, 255], can_id: 0x123 })).toEqual([
      ['addr', '0x42 (66)'],
      ['write_hex', long],
      ['read', '2'],
      ['data', '01 FF'],
      ['can_id', '0x123 (291)'],
    ])
  })
})

describe('createConfirmStore', () => {
  it('answers the pending ask, and a new ask declines the old one', async () => {
    const st = createConfirmStore()
    const seen = vi.fn()
    st.subscribe(seen)
    const first = st.ask('power_on', { supply: '5v' })
    const second = st.ask('i2c_open', { sda: 2 })
    await expect(first).resolves.toBe(false)
    expect(st.get()?.tool).toBe('i2c_open')
    st.answer(true)
    await expect(second).resolves.toBe(true)
    expect(st.get()).toBeNull()
    expect(seen).toHaveBeenCalledTimes(3)
  })
})

describe('approved calls', () => {
  it('go confirmed at once, with no dialog', async () => {
    const bodies: { confirmed: boolean }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ text: 'ok' }))
    }))
    const onResult = vi.fn()
    function H() {
      const { call, dialog } = useBenchCall('/api/tool')
      useEffect(() => {
        void call('i2c_transfer', { addr: 0x76, write_hex: 'd0', read: 1 }, { approved: true }).then(onResult)
      }, [call])
      return <MantineProvider>{dialog}</MantineProvider>
    }
    render(<H />)
    await waitFor(() => expect(onResult).toHaveBeenCalled())
    expect(bodies.map((b) => b.confirmed)).toEqual([true])
    expect(screen.queryByText('Run it')).toBeNull()
  })
})

describe('FlashControls', () => {
  const store = { upload: vi.fn(), recent: async () => [{ name: 'app.elf', path: '/f/app.elf', size: 2048, modified: '' }] }
  const flashOk = { ok: true, returncode: 0, target_unreachable: false, stalled: false, stdout_tail: '', stderr_tail: '' }

  it('keeps the result across a remount, and with the console open power-cycles for the console', async () => {
    const { FlashControls } = await import('./FlashControls')
    const seen: { tool: string; args: Record<string, unknown>; approved?: boolean }[] = []
    const call = vi.fn(async (tool: string, args: Record<string, unknown> = {}, opts?: { approved?: boolean }): Promise<BenchResult> => {
      seen.push({ tool, args, approved: opts?.approved })
      if (tool === 'wiring') return { text: '', structured: { supply: '5v', swd_target: 'target/stm32f4x.cfg', profile: { swd_swclk: 11, swd_swdio: 12 } } }
      if (tool === 'flash') return { text: '', structured: flashOk, ms: 3600 }
      if (tool === 'power_cycle_and_capture') return { text: 'PinConflictError: uart_proxy_start: pin conflict: LA3 is in use by uart_rx', is_error: true }
      return { text: '', structured: {} }
    })
    const first = render(<MantineProvider><FlashControls call={call} firmware={store} /></MantineProvider>)
    const btn = await screen.findByRole('button', { name: 'Flash' })
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(btn)
    await screen.findByText('flashed')
    first.unmount()
    render(<MantineProvider><FlashControls call={call} firmware={store} /></MantineProvider>)
    expect(await screen.findByText('flashed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Power-cycle and show the boot log' }))
    expect((await screen.findByTestId('boot-note')).textContent).toContain('boot log is in the Console')
    expect(seen.find((x) => x.tool === 'power_cycle_and_capture')?.args).toEqual({ duration_s: 4 })
    expect(seen.filter((x) => x.tool.startsWith('power_o')).map((x) => [x.tool, x.approved ?? false])).toEqual([['power_off', false], ['power_on', true]])
  })

  it('with the UART open per status, power-cycles once without calling the capture tool', async () => {
    cleanup()
    const { FlashControls } = await import('./FlashControls')
    const seen: string[] = []
    const call = vi.fn(async (tool: string): Promise<BenchResult> => {
      seen.push(tool)
      if (tool === 'wiring') return { text: '', structured: { supply: '5v', swd_target: 'target/stm32f4x.cfg', profile: { swd_swclk: 11, swd_swdio: 12 } } }
      if (tool === 'flash') return { text: '', structured: flashOk, ms: 100 }
      if (tool === 'status') return { text: '', structured: { session: { uart_open: true } } }
      return { text: '', structured: {} }
    })
    render(<MantineProvider><FlashControls call={call} firmware={store} /></MantineProvider>)
    const btn = await screen.findByRole('button', { name: 'Flash' })
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(btn)
    await screen.findByText('flashed')
    seen.length = 0
    fireEvent.click(screen.getByRole('button', { name: 'Power-cycle and show the boot log' }))
    await screen.findByTestId('boot-note')
    expect(seen).not.toContain('power_cycle_and_capture')
    expect(seen.filter((t) => t.startsWith('power_o'))).toEqual(['power_off', 'power_on'])
  })

  it('asks for the SWD pins in the pins profile, and does not flash without them', async () => {
    cleanup()
    const { FlashControls } = await import('./FlashControls')
    const call = vi.fn(async (tool: string): Promise<BenchResult> => {
      if (tool === 'wiring') return { text: '', structured: { supply: '5v', swd_target: 'target/stm32f4x.cfg', profile: {} } }
      return { text: '', structured: {} }
    })
    render(<MantineProvider><FlashControls call={call} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-no-swd')).textContent).toContain('Set SWCLK and SWDIO in the Pins tab')
    expect((screen.getByRole('button', { name: 'Flash' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('FlashControls debug port', () => {
  const store = { upload: vi.fn(), recent: async () => [{ name: 'app.elf', path: '/f/app.elf', size: 2048, modified: '' }] }
  const callWith = (profile: Record<string, unknown>, swd_target = 'target/stm32f4x.cfg') =>
    vi.fn(async (tool: string): Promise<BenchResult> => (tool === 'wiring' ? { text: '', structured: { supply: '5v', swd_target, profile } } : { text: '', structured: {} }))

  it('says JTAG for JTAG-only wiring and enables Flash', async () => {
    cleanup()
    const { FlashControls } = await import('./FlashControls')
    render(<MantineProvider><FlashControls call={callWith({ jtag_tck: 1, jtag_tms: 2, jtag_tdi: 3, jtag_tdo: 4 })} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-transport')).textContent).toContain('JTAG on LA1 / LA2 / LA3 / LA4')
    const btn = screen.getByRole('button', { name: 'Flash' }) as HTMLButtonElement
    await waitFor(() => expect(btn.disabled).toBe(false))
  })
  it('says SWD with both wired, and JTAG when the target only has JTAG', async () => {
    cleanup()
    const { FlashControls } = await import('./FlashControls')
    const profile = { swd_swclk: 11, swd_swdio: 12, jtag_tck: 11, jtag_tms: 12, jtag_tdi: 3, jtag_tdo: 4 }
    render(<MantineProvider><FlashControls call={callWith(profile)} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-transport')).textContent).toContain('SWD on LA11 / LA12')
    cleanup()
    render(<MantineProvider><FlashControls call={callWith(profile, 'target/esp32.cfg')} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-transport')).textContent).toContain('JTAG on LA11 / LA12 / LA3 / LA4')
  })
  it('follows the profile debug_port, and names the missing pins when it is incomplete', async () => {
    cleanup()
    const { FlashControls } = await import('./FlashControls')
    const profile = { swd_swclk: 11, swd_swdio: 12, jtag_tck: 11, jtag_tms: 12, jtag_tdi: 3, jtag_tdo: 4 }
    render(<MantineProvider><FlashControls call={callWith({ ...profile, debug_port: 'jtag' })} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-transport')).textContent).toContain('JTAG on LA11 / LA12 / LA3 / LA4')
    cleanup()
    render(<MantineProvider><FlashControls call={callWith({ swd_swclk: 11, swd_swdio: 12, debug_port: 'jtag' })} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('flash-no-swd')).textContent).toContain('jtag_tck, jtag_tms, jtag_tdi, jtag_tdo are not set')
  })
})

describe('parseWaveformCsv', () => {
  it('takes one value per line', async () => {
    const { parseWaveformCsv } = await import('./GeneratorControls')
    expect(parseWaveformCsv('0\n1.5\n\n3\n')).toEqual({ samples: [0, 1.5, 3], rateHz: undefined })
  })
  it('reads the rate from a time column and skips a header', async () => {
    const { parseWaveformCsv } = await import('./GeneratorControls')
    const r = parseWaveformCsv('time,volts\n0,0.1\n0.001,0.2\n0.002,0.3\n')
    expect(r.samples).toEqual([0.1, 0.2, 0.3])
    expect(r.rateHz).toBeCloseTo(1000)
  })
})

describe('newerVersion', () => {
  it('compares dotted versions numerically', async () => {
    const { newerVersion } = await import('./PodUpdate')
    expect(newerVersion('3.10.2', '3.10.1')).toBe(true)
    expect(newerVersion('3.10.1', '3.10.1')).toBe(false)
    expect(newerVersion('3.9.9', '3.10.0')).toBe(false)
    expect(newerVersion('v3.11.0', '3.10.12')).toBe(true)
    expect(newerVersion(undefined, '3.10.1')).toBe(false)
  })
})

describe('SPI flash helpers', () => {
  it('parses hex, decimal and k addresses', async () => {
    const { parseSpiAddr } = await import('./SpiFlashControls')
    expect(parseSpiAddr('0x1000')).toBe(4096)
    expect(parseSpiAddr('4096')).toBe(4096)
    expect(parseSpiAddr('64k')).toBe(65536)
    expect(parseSpiAddr('zz')).toBeNaN()
  })
  it('dumps hex with addresses and ASCII', async () => {
    const { hexDump } = await import('./SpiFlashControls')
    expect(hexDump('48690a', 0x100)).toBe('000100  48 69 0a' + ' '.repeat(39) + '  Hi.')
  })
})

describe('ConsoleTerminal', () => {
  it('opens the UART with the profile frame by default, and with parity and stop bits when picked', async () => {
    const { ConsoleTerminal } = await import('./ConsoleTerminal')
    // The log poll and the console's uart_read poll never answer here, so neither loops.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    const calls: [string, Record<string, unknown> | undefined][] = []
    const call = vi.fn((tool: string, args?: Record<string, unknown>) => {
      if (tool !== 'uart_open') return new Promise<never>(() => {})
      calls.push([tool, args])
      return Promise.resolve({ text: '{}', structured: { open: true } })
    })
    render(
      <MantineProvider>
        <ConsoleTerminal call={call} logBase="/api/console" agentRunning={false} />
      </MantineProvider>,
    )
    fireEvent.click(await screen.findByText('Open UART'))
    await waitFor(() => expect(calls.length).toBe(1))
    expect(calls[0]).toEqual(['uart_open', {}])
    cleanup()
    render(
      <MantineProvider>
        <ConsoleTerminal call={call} logBase="/api/console" agentRunning={false} />
      </MantineProvider>,
    )
    fireEvent.click(screen.getAllByLabelText(/Parity and stop bits/)[0])
    fireEvent.click(await screen.findByRole('option', { name: '8E2', hidden: true }))
    fireEvent.click(screen.getByText('Open UART'))
    await waitFor(() => expect(calls.length).toBe(2))
    expect(calls[1]).toEqual(['uart_open', { parity: 'even', stop_bits: 2 }])
  })
})

describe('ConsoleTerminal one wire and boot entry', () => {
  it('sends half_duplex without tx and the entry with its bytes', async () => {
    localStorage.clear()
    const { ConsoleTerminal } = await import('./ConsoleTerminal')
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    const calls: [string, Record<string, unknown> | undefined][] = []
    const call = vi.fn((tool: string, args?: Record<string, unknown>) => {
      if (tool !== 'uart_open') return new Promise<never>(() => {})
      calls.push([tool, args])
      return Promise.resolve({ text: '{}', structured: { open: true } })
    })
    render(
      <MantineProvider>
        <ConsoleTerminal call={call} logBase="/api/console" agentRunning={false} />
      </MantineProvider>,
    )
    fireEvent.click(screen.getByLabelText('One wire and boot entry'))
    fireEvent.click(await screen.findByLabelText('One wire (half duplex)'))
    fireEvent.click(screen.getByLabelText('Boot entry before opening'))
    fireEvent.change(screen.getByLabelText('First bytes (hex)'), { target: { value: '00 c5' } })
    fireEvent.click(screen.getByText('Open UART'))
    await waitFor(() => expect(calls.length).toBe(1))
    expect(calls[0]).toEqual(['uart_open', { half_duplex: true, entry: { reset_ms: 10, tx_low: true, hold_ms: 10, idle_ms: 10, data_hex: '00c5' } }])
    expect(JSON.parse(localStorage.getItem('benchpod.uartLine') as string).halfDuplex).toBe(true)
    localStorage.clear()
  })
})

describe('describeCall', () => {
  it('has a sentence for uart_open and every other risky tool', () => {
    expect(describeCall('uart_open', { rx: 3, tx: 4, baud: 115200 })).toBe('Open the UART on LA3 (RX) and LA4 (TX) at 115200 baud?')
    expect(describeCall('uart_open', {})).toBe("Open the UART on the pins profile's pins?")
    const risky = ['reset_target', 'spi_flash_program', 'dac_output', 'current_out', 'generate', 'replay', 'control_loop', 'analog_path', 'set_la_voltage', 'set_wiring', 'fpga_image', 'calibrate', 'calibrate_dac', 'calibrate_adc_gain', 'lan_tls', 'usb_network', 'command', 'can_respond', 'sensor_start', 'sensor_fault', 'sensor_stimulus_start', 'sensor_stimulus_load', 'sensor_set', 'la_dir', 'la_step', 'vision_press', 'vision_tap', 'vision_connect', 'vision_calibrate', 'vision_add_reference', 'save_capture_as_recording']
    for (const t of risky) expect(describeCall(t, {}), t).toMatch(/\?$/)
  })

  it('says what a confirmed call does in one sentence, or leaves it to the arguments', () => {
    expect(describeCall('set_pull', { la: [2, 1], pull: 'up' })).toBe('Pull LA2 and LA1 up?')
    expect(describeCall('set_pull', { la: [7], pull: 'down' })).toBe('Pull LA7 down?')
    expect(describeCall('set_pull', { la: [7], pull: 'off' })).toBe('Switch off the pull resistors on LA7?')
    expect(describeCall('set_pull', { la: [2, 1], pull: 'off' })).toBe('Switch off the pull resistors on LA2 and LA1?')
    expect(describeCall('i2c_open', { sda: 2, scl: 1, hz: 100000, pullups: 'pod' })).toBe('Open I2C on LA2 (SDA) and LA1 (SCL) at 100 kHz?')
    expect(describeCall('gpio_write', { la: 5, value: 1 })).toBe('Drive LA5 high?')
    expect(describeCall('flash', { file: '/f/x.elf', target: 'target/stm32f4x.cfg' })).toBe('Flash x.elf to the board over SWD?')
    expect(describeCall('flash', { file: '/f/x.elf', target: 'target/esp32.cfg' })).toBe('Flash x.elf to the board over JTAG?')
    expect(describeCall('flash', { file: '/f/app.bin', target: 'esp32s3' })).toBe('Flash app.bin to the ESP32S3 over its UART?')
    expect(describeCall('gpio_mystery', {})).toBeNull()
  })
})

describe('EspFlashControls', () => {
  const store = { upload: vi.fn(), recent: async () => [{ name: 'app.bin', path: '/f/app.bin', size: 4096, modified: '' }, { name: 'x.elf', path: '/f/x.elf', size: 1, modified: '' }] }

  it('flashes an ESP32 with the pins from the profile', async () => {
    cleanup()
    const { EspFlashControls } = await import('./EspFlashControls')
    const seen: { tool: string; args: Record<string, unknown> }[] = []
    const call = vi.fn(async (tool: string, args: Record<string, unknown> = {}): Promise<BenchResult> => {
      seen.push({ tool, args })
      if (tool === 'wiring') return { text: '', structured: { profile: { uart_rx: 3, uart_tx: 4, signals: [{ la: 6, name: 'BOOT' }] } } }
      if (tool === 'flash') return { text: '', structured: { ok: true, stdout_tail: 'ESP32-S3: 1 region(s)' } }
      return { text: '', structured: {} }
    })
    render(<MantineProvider><EspFlashControls call={call} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('esp-pins')).textContent).toContain('RX LA3 · TX LA4 · BOOT LA6')
    const flash = screen.getByRole('button', { name: 'Flash' })
    expect((flash as HTMLButtonElement).disabled).toBe(true) // no image picked yet
  })

  it('asks for the UART and BOOT pins in the pins profile', async () => {
    cleanup()
    const { EspFlashControls } = await import('./EspFlashControls')
    const call = vi.fn(async (tool: string): Promise<BenchResult> =>
      tool === 'wiring' ? { text: '', structured: { profile: { uart_rx: 3, uart_tx: 4, signals: [] } } } : { text: '', structured: {} },
    )
    render(<MantineProvider><EspFlashControls call={call} firmware={store} /></MantineProvider>)
    expect((await screen.findByTestId('esp-no-pins')).textContent).toContain('signal named BOOT')
  })
})

describe('PodSettings (firmware 4.0)', () => {
  it('sends usb-network as enabled, and offers only Required for signatures', async () => {
    cleanup()
    const { PodSettings } = await import('./PodSettings')
    const status = { connection: 'usb', kind: 'usb_net', firmware: { version: '4.0.0', sig_policy: 'audit', usb: { enabled: true } } }
    const call = vi.fn(async (): Promise<BenchResult> => ({ text: '', structured: status }))
    const seen: [string, Record<string, unknown> | undefined][] = []
    const podCall = vi.fn(async (tool: string, args?: Record<string, unknown>): Promise<BenchResult> => {
      if (tool !== 'wifi-bridge-status') seen.push([tool, args])
      return { text: 'ok' }
    })
    render(<MantineProvider><PodSettings call={call} podCall={podCall} /></MantineProvider>)
    const usb = (await screen.findByLabelText('USB network adapter')) as HTMLInputElement
    await waitFor(() => expect(usb.checked).toBe(true))
    expect(screen.queryByText('Permissive')).toBeNull()
    fireEvent.click(usb)
    await waitFor(() => expect(seen[0]).toEqual(['usb-network', { enabled: false }]))
    fireEvent.click(await screen.findByRole('button', { name: 'Require signatures' }))
    await waitFor(() => expect(seen[1]).toEqual(['sig-policy', { set: 'required' }]))
  })

  it('shows the Wi-Fi bridge, and resets it with one question only', async () => {
    const { PodSettings } = await import('./PodSettings')
    const call = vi.fn(async (): Promise<BenchResult> => ({ text: '', structured: { firmware: { version: '4.2.8' } } }))
    const wifi = { mode: 'pod', state: 'connected', connected: true, ssid: 'lab', rssi_dbm: -50, channel: 6, mac: 'ec:c9:ff:00:00:01', version: '0.1.9', paired: true, genuine: true }
    const podCall = vi.fn<BenchCall>(async (tool) => ({ text: tool === 'wifi-bridge-status' ? JSON.stringify(wifi) : 'ok' }))
    render(<MantineProvider env="test"><PodSettings call={call} podCall={podCall} /></MantineProvider>)
    expect((await screen.findByTestId('wifi-bridge')).textContent).toContain('lab · -50 dBm (good) · channel 6')
    fireEvent.click(screen.getByRole('button', { name: 'Reset…' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }))
    // approved: the panel asked, so the host does not ask again.
    await waitFor(() => expect(podCall).toHaveBeenCalledWith('wifi-bridge-reset', {}, { approved: true }))
  })
})

describe('PodLog', () => {
  it('reads the log on a click, switches to the one before a crash and downloads what it shows', async () => {
    cleanup()
    const { PodSettings } = await import('./PodSettings')
    const status = { connection: 'usb:benchpod-c2f662', kind: 'usb_net', firmware: { version: '4.3.0' } }
    const call = vi.fn(async (): Promise<BenchResult> => ({ text: '', structured: status }))
    let logs: BenchResult = { text: JSON.stringify({ log: '0.1 [net] up\n', previous: '9.9 [fault] hang\n' }) }
    const podCall = vi.fn<BenchCall>(async (tool) => (tool === 'log' ? logs : { text: '', is_error: true }))
    const blobs: Blob[] = []
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:log')) as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    render(<MantineProvider env="test"><PodSettings call={call} podCall={podCall} /></MantineProvider>)
    const show = await screen.findByRole('button', { name: 'Show log' })
    await waitFor(() => expect((show as HTMLButtonElement).disabled).toBe(false))
    expect(podCall.mock.calls.some(([t]) => t === 'log')).toBe(false)
    fireEvent.click(show)
    await screen.findByText(/\[net\] up/)
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    fireEvent.click(screen.getByLabelText('Before the crash'))
    await screen.findByText(/\[fault\] hang/)
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(names).toEqual(['benchpod-c2f662.log', 'benchpod-c2f662-before-crash.log'])
    expect(blobs.map((b) => b.size)).toEqual([13, 17])
    // Older firmware: the CLI's own words.
    logs = { text: "log: this firmware cannot return its log; update the pod's firmware (newer than 4.2.9)", is_error: true }
    fireEvent.click(screen.getByRole('button', { name: 'Refresh log' }))
    await screen.findByText(/cannot return its log/)
    click.mockRestore()
  })
})

describe('PodUpdate', () => {
  it('Retry runs the release check again and clears the failure message', async () => {
    const { PodUpdate } = await import('./PodUpdate')
    const info = vi
      .fn()
      .mockResolvedValueOnce({ running: '4.0.10', files: [], cli: '/x', latest_error: 'context deadline exceeded' })
      .mockResolvedValue({ running: '4.0.10', files: [], cli: '/x', latest: '4.0.10' })
    const updater = { info, addFile: vi.fn(), clearFiles: vi.fn(), update: vi.fn() }
    render(<MantineProvider><PodUpdate updater={updater} connected /></MantineProvider>)
    await screen.findByText(/Could not check for a new release: context deadline exceeded/)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText(/Could not check/)).toBeNull())
    expect(info).toHaveBeenCalledTimes(2)
  })
})
