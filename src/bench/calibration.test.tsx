// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import type { BenchCall, BenchResult } from './benchCall'
import { CalibrationControls } from './CalibrationControls'

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})
afterEach(cleanup)

describe('CalibrationControls DMM flow', () => {
  it('keeps the output path fixed while the first set point is being driven', async () => {
    let finish: (r: BenchResult) => void = () => {}
    const call = vi.fn<BenchCall>(async (tool) => {
      if (tool === 'dac_output') return new Promise<BenchResult>((res) => (finish = res))
      return { text: '{}' }
    })
    render(
      <MantineProvider>
        <CalibrationControls call={call} />
      </MantineProvider>,
    )
    const path12 = screen.getByLabelText('12v') as HTMLInputElement
    expect(path12.disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /Drive .* V/ }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('dac_output', { path: '5v', volts: expect.any(Number) }))
    // The drive is in flight: the path control is off, and a click on it changes nothing.
    expect(path12.disabled).toBe(true)
    fireEvent.click(path12)
    await act(async () => finish({ text: '{"code16": 12345}' }))
    expect((screen.getByLabelText('5v') as HTMLInputElement).checked).toBe(true)
    expect(path12.disabled).toBe(true)   // step 1: still fixed until the line is stored or canceled
  })
})
