// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { ConversationList, groupConversations, relativeTime, type ConversationSummary } from './Conversations'

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})
afterEach(cleanup)

const now = Date.parse('2026-12-01T12:00:00Z')
const list: ConversationSummary[] = [
  { id: 'a', title: 'Boot log', pod_id: 'p1', pod_name: 'benchpod-30a9f1', updated_at: '2026-12-01T11:58:00Z' },
  { id: 'b', title: 'I2C scan', pod_id: 'p2', pod_name: 'benchpod-c2f662', updated_at: '2026-12-01T09:00:00Z' },
  { id: 'c', title: 'Rail current', pod_id: 'p1', pod_name: 'benchpod-30a9f1', updated_at: '2026-11-28T09:00:00Z' },
]

describe('relativeTime', () => {
  it('counts minutes, hours and days, then shows the date', () => {
    expect(relativeTime('2026-12-01T11:59:30Z', now)).toBe('now')
    expect(relativeTime('2026-12-01T11:55:00Z', now)).toBe('5m')
    expect(relativeTime('2026-12-01T09:00:00Z', now)).toBe('3h')
    expect(relativeTime('2026-11-28T12:00:00Z', now)).toBe('3d')
    expect(relativeTime('2026-10-01T12:00:00Z', now)).toMatch(/Oct/)
    expect(relativeTime(undefined, now)).toBe('')
  })
})

describe('groupConversations', () => {
  it("puts this pod's first and groups the others", () => {
    const g = groupConversations(list, 'p1')
    expect(g.mine.map((c) => c.id)).toEqual(['a', 'c'])
    expect(g.others).toEqual([{ pod: 'p2', name: 'benchpod-c2f662', items: [list[1]] }])
    expect(groupConversations(list).mine).toHaveLength(3)
  })
})

function show(props: Partial<Parameters<typeof ConversationList>[0]> = {}) {
  const p = { conversations: list, current: 'a', pod: 'p1', onNew: vi.fn(), onOpen: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), ...props }
  render(
    <MantineProvider>
      <ConversationList {...p} />
    </MantineProvider>,
  )
  return p
}

describe('ConversationList', () => {
  it("shows this pod's conversations and the other pods collapsed until clicked", () => {
    const p = show()
    expect(screen.getByText('Boot log')).toBeTruthy()
    expect(screen.getByText('Rail current')).toBeTruthy()
    expect(screen.queryByText('I2C scan')).toBeNull()
    fireEvent.click(screen.getByText('benchpod-c2f662'))
    fireEvent.click(screen.getByText('I2C scan'))
    expect(p.onOpen).toHaveBeenCalledWith(list[1])
  })

  it('opens another conversation, not the current one again', () => {
    const p = show()
    fireEvent.click(screen.getByText('Boot log'))
    expect(p.onOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Rail current'))
    expect(p.onOpen).toHaveBeenCalledWith(list[2])
  })

  it('New starts a conversation; while a run goes on it waits', () => {
    const p = show()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(p.onNew).toHaveBeenCalled()
    cleanup()
    const q = show({ running: true })
    expect((screen.getByRole('button', { name: 'New' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Rail current'))
    expect(q.onOpen).not.toHaveBeenCalled()
  })

  it('renames and deletes from the row menu', async () => {
    const p = show()
    fireEvent.click(screen.getByLabelText('More for Rail current'))
    fireEvent.click(await screen.findByText('Rename'))
    const input = screen.getByLabelText('Conversation title')
    fireEvent.change(input, { target: { value: 'Idle current' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(p.onRename).toHaveBeenCalledWith('c', 'Idle current')

    fireEvent.click(screen.getByLabelText('More for Rail current'))
    fireEvent.click(await screen.findByText('Delete'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(p.onDelete).toHaveBeenCalledWith('c')
  })

  it('says when there is nothing yet', () => {
    show({ conversations: [] })
    expect(screen.getByText('No conversations yet.')).toBeTruthy()
  })
})
