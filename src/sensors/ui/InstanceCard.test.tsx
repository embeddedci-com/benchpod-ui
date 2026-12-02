// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { InstanceCard } from './RunPanel'
import { keyLabel } from './Preview'

afterEach(cleanup)

describe('InstanceCard without the definition', () => {
  it('labels the live values like the editor, not with raw keys', () => {
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia
    const inst = { instance: 'bmp', kind: 'i2c' as const, name: 'bmp280', running: true, values: { temperature_c: 25, pressure_pa: 101325, humidity_pct: 40 } }
    render(
      <MantineProvider>
        <InstanceCard pod={null} inst={inst} block={null} onChanged={() => {}} />
      </MantineProvider>,
    )
    for (const l of ['Temperature (C)', 'Pressure (Pa)', 'Humidity (%)']) expect(screen.getByLabelText(l)).toBeTruthy()
    expect(screen.queryByText('temperature_c')).toBeNull()
  })

  it('keyLabel keeps unknown suffixes', () => {
    expect(keyLabel('temperature_c')).toBe('Temperature (C)')
    expect(keyLabel('co2_ppm')).toBe('Co2 (ppm)')
    expect(keyLabel('gain')).toBe('Gain')
    expect(keyLabel('wind_speed')).toBe('Wind speed')
  })
})
