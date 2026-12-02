import { afterEach, describe, expect, it } from 'vitest'
import {
  canonicalPulls,
  coerceStoredWiring,
  currentPullBoard,
  effectiveWiring,
  LA_PULLS,
  PULL_CHANNELS,
  pullBoardFor,
  pullDirections,
  pullLabel,
  setPullBoard,
  validateWiring,
  WIRING_UNDEFINED,
  type Wiring,
} from './model'
import { pinPullDirs, pinViews, pullSwitchLabel, setPinPull } from './pins'

const apply = (w: Wiring, patch: Partial<Wiring>): Wiring => ({ ...w, ...patch })
const base: Wiring = { ...WIRING_UNDEFINED, la_mv: 3300, supply: '5v', i2c_addr: '0x76', uart_rx: 5, uart_tx: 4, i2c_sda: 11, i2c_scl: 12 }

afterEach(() => setPullBoard('v3'))

describe('the pull table follows the pod', () => {
  it('picks v4 only for a pod that reports vref_out', () => {
    expect(pullBoardFor(undefined)).toBe('v3')
    expect(pullBoardFor(['wifi', 'usb_cc'])).toBe('v3')
    expect(pullBoardFor(['wifi', 'vref_out'])).toBe('v4')
  })

  it('v3 (the default): LA9-LA14 have no pull', () => {
    expect(currentPullBoard()).toBe('v3')
    expect(PULL_CHANNELS).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(LA_PULLS.map((p) => p.dirs.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0])
    expect(setPinPull(base, 9, true)).toEqual({})
    expect(validateWiring({ ...base, pulls: [9] } as unknown as Record<string, unknown>).errors[0].message).toContain('LA1-LA8')
    expect(coerceStoredWiring({ pulls: [1, 9] }).pulls).toEqual([1])
  })

  it('v4: every channel pulls up or down with 10k, 2.2k or both', () => {
    setPullBoard('v4')
    expect(currentPullBoard()).toBe('v4')
    expect(PULL_CHANNELS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    for (const p of LA_PULLS) {
      expect(p).toMatchObject({ dir: 'up', dirs: ['up', 'down'], ohms: '10k', strengths: ['10k', '2.2k', 'both'] })
    }
    expect(LA_PULLS.map(pullLabel)).toEqual(Array(14).fill('pull-up/down 10k'))
    expect(pullSwitchLabel(LA_PULLS[8])).toBe('Pull-up/down (10k)')
  })

  it('v4: a pin can be pulled down and the profile validates', () => {
    setPullBoard('v4')
    let w = apply(base, setPinPull(base, 12, 'down'))
    expect(w.pulls).toEqual({ '12': 'down' })
    w = apply(w, setPinPull(w, 9, 'up'))
    expect(w.pulls).toEqual({ '9': 'up', '12': 'down' })
    expect(pinViews(w)[11]).toMatchObject({ pullOn: true, pullDir: 'down' })
    expect(validateWiring(w as unknown as Record<string, unknown>).errors).toEqual([])
    // every pull in the default direction stays a list
    expect(canonicalPulls(pullDirections([9, 14]))).toEqual([9, 14])
    expect(coerceStoredWiring({ pulls: [1, 9, 14] }).pulls).toEqual([1, 9, 14])
    expect(coerceStoredWiring({ pulls: { '3': 'down' } }).pulls).toEqual({ '3': 'down' })
  })

  it('v4: warnings name the channel, and an unset pulls key is not a pull-down', () => {
    setPullBoard('v4')
    expect(effectiveWiring(base).pulls).toBeNull()
    expect(validateWiring(base as unknown as Record<string, unknown>).warnings).toEqual([])
    const down = apply(base, { pulls: { '11': 'down' } })
    const w = validateWiring(down as unknown as Record<string, unknown>).warnings
    expect(w).toHaveLength(1)
    expect(w[0].message).toContain('LA11')
    expect(w[0].message).not.toContain('LA7/LA8')
  })

  it("v4: a live entry without pull_dirs keeps the table's both ways", () => {
    setPullBoard('v4')
    expect(pinPullDirs(LA_PULLS[8], { pull: 'up' })).toEqual(['up', 'down'])
    expect(pinPullDirs(LA_PULLS[8], { pull: 'up', pull_dirs: ['up'] })).toEqual(['up'])
    setPullBoard('v3')
    expect(pinPullDirs(LA_PULLS[6], { pull: 'down' })).toEqual(['down'])
  })
})
