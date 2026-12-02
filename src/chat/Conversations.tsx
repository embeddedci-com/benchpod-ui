import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActionIcon, Box, Button, Group, Menu, Popover, ScrollArea, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core'

// The chat history, like Claude Code's session list: "New" on top, then the saved conversations,
// newest first. A host with several pods (the web app) passes `pod`: that pod's conversations come
// first, the other pods' sit under their name, collapsed until clicked. Opening one continues it.
//
// Both hosts serve the same REST API under a base path (the desktop app: /api/conversations; the
// web app: /api/benchpod/devices/<id>/ai/conversations):
//   GET    <base>                 {"conversations": [summary...], "current": "<id>" | ""}
//   POST   <base>/<id>/open       the conversation continues in the chat (409 while a run is going)
//   PATCH  <base>/<id>            {"title": "..."}
//   DELETE <base>/<id>            deleting the one in the chat clears the chat
// "New" is the chat's own reset (useChat().reset); the next message starts a new conversation.

export type ConversationSummary = {
  id: string
  title: string
  /** The pod it ran on (the web app: its device id and name; the desktop app: the connection). */
  pod_id?: string
  pod_name?: string
  created_at?: string
  updated_at: string
}

export type ConversationsApi = {
  list: () => Promise<{ conversations: ConversationSummary[]; current?: string }>
  open: (id: string) => Promise<void>
  rename: (id: string, title: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

async function check(r: Response): Promise<Response> {
  if (!r.ok) throw new Error((await r.text().catch(() => '')).trim() || `HTTP ${r.status}`)
  return r
}

/** The REST API above, at `base`. */
export function restConversations(base: string, headers?: () => Record<string, string>): ConversationsApi {
  const h = (json: boolean) => ({ ...(json ? { 'Content-Type': 'application/json' } : {}), ...(headers?.() ?? {}) })
  const at = (id: string) => `${base}/${encodeURIComponent(id)}`
  return {
    list: async () => {
      const body = (await (await check(await fetch(base, { headers: h(false), credentials: 'same-origin' }))).json()) as {
        conversations?: ConversationSummary[]
        current?: string
      }
      return { conversations: body.conversations ?? [], current: body.current || undefined }
    },
    open: async (id) => void (await check(await fetch(`${at(id)}/open`, { method: 'POST', headers: h(false), credentials: 'same-origin' }))),
    rename: async (id, title) =>
      void (await check(await fetch(at(id), { method: 'PATCH', headers: h(true), body: JSON.stringify({ title }), credentials: 'same-origin' }))),
    remove: async (id) => void (await check(await fetch(at(id), { method: 'DELETE', headers: h(false), credentials: 'same-origin' }))),
  }
}

/** The list, kept current by the host: call refresh after a run ends, after New and after opening. */
export function useConversations(api: ConversationsApi | null) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [current, setCurrent] = useState<string | undefined>()
  const [error, setError] = useState('')
  const apiRef = useRef(api)
  apiRef.current = api
  const refresh = useCallback(async () => {
    const a = apiRef.current
    if (!a) return
    try {
      const l = await a.list()
      setConversations(l.conversations)
      setCurrent(l.current)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => {
    void refresh()
  }, [api, refresh])
  const act = useCallback(
    async (fn: (a: ConversationsApi) => Promise<void>) => {
      const a = apiRef.current
      if (!a) return false
      try {
        await fn(a)
        setError('')
        return true
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return false
      } finally {
        void refresh()
      }
    },
    [refresh],
  )
  return {
    conversations,
    current,
    error,
    refresh,
    /** Loads it into the chat; true when it worked (then the host reloads the chat). */
    open: (id: string) => act((a) => a.open(id)),
    rename: (id: string, title: string) => act((a) => a.rename(id, title)),
    remove: (id: string) => act((a) => a.remove(id)),
    /** The one in the chat left the list (New): nothing is current until the next run saves. */
    clearCurrent: () => setCurrent(undefined),
  }
}

/** "now", "5m", "3h", "2d", then the date. */
export function relativeTime(iso: string | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`
  const d = new Date(t)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) })
}

/** Conversations grouped for the list: this pod's, then each other pod's (newest pod first). */
export function groupConversations(list: ConversationSummary[], pod?: string): { mine: ConversationSummary[]; others: { pod: string; name: string; items: ConversationSummary[] }[] } {
  if (!pod) return { mine: list, others: [] }
  const mine: ConversationSummary[] = []
  const others = new Map<string, { pod: string; name: string; items: ConversationSummary[] }>()
  for (const c of list) {
    if (!c.pod_id || c.pod_id === pod) {
      mine.push(c)
      continue
    }
    const g = others.get(c.pod_id) ?? { pod: c.pod_id, name: c.pod_name || c.pod_id, items: [] }
    g.items.push(c)
    others.set(c.pod_id, g)
  }
  return { mine, others: [...others.values()] }
}

function Icon({ d, size = 14 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}
const PLUS = 'M12 5v14M5 12h14'
const DOTS = 'M5 12h.01M12 12h.01M19 12h.01'
const CHEVRON_RIGHT = 'm9 6 6 6-6 6'
const CHEVRON_DOWN = 'm6 9 6 6 6-6'
/** A clock with a back arrow: the history. */
export const HISTORY_ICON = 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2'

export type ConversationListProps = {
  conversations: ConversationSummary[]
  /** The conversation in the chat. */
  current?: string
  /** This pod's id: its conversations first, the other pods' grouped under their name and
   * collapsed. Unset: one list. */
  pod?: string
  /** A run is going: New and opening wait for it. */
  running?: boolean
  onNew: () => void
  onOpen: (c: ConversationSummary) => void
  onRename: (id: string, title: string) => void | Promise<unknown>
  onDelete: (id: string) => void | Promise<unknown>
  /** An error from the last list call or action. */
  error?: string
}

function Row({
  c,
  active,
  running,
  onOpen,
  onRename,
  onDelete,
}: {
  c: ConversationSummary
  active: boolean
  running?: boolean
  onOpen: () => void
  onRename: (title: string) => void | Promise<unknown>
  onDelete: () => void | Promise<unknown>
}) {
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view')
  const [draft, setDraft] = useState(c.title)
  const [hover, setHover] = useState(false)
  const [menu, setMenu] = useState(false)
  if (mode === 'rename') {
    const save = () => {
      const t = draft.trim()
      setMode('view')
      if (t && t !== c.title) void onRename(t)
    }
    return (
      <TextInput
        size="xs"
        autoFocus
        aria-label="Conversation title"
        value={draft}
        maxLength={200}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save()
          if (e.key === 'Escape') {
            setDraft(c.title)
            setMode('view')
          }
        }}
      />
    )
  }
  if (mode === 'delete') {
    return (
      <Box px={8} py={6} style={{ borderRadius: 6, background: 'var(--mantine-color-red-light)' }}>
        <Text size="xs" lineClamp={1} mb={4}>
          Delete “{c.title}”?
        </Text>
        <Group gap={6}>
          <Button
            size="compact-xs"
            color="red"
            onClick={() => {
              setMode('view')
              void onDelete()
            }}
          >
            Delete
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => setMode('view')}>
            Cancel
          </Button>
        </Group>
      </Box>
    )
  }
  return (
    <Group
      gap={0}
      wrap="nowrap"
      data-testid="conversation"
      data-active={active || undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ borderRadius: 6, background: active ? 'var(--mantine-color-default-hover)' : undefined }}
    >
      <UnstyledButton
        onClick={onOpen}
        disabled={running && !active}
        aria-current={active || undefined}
        title={c.title}
        style={{ flex: 1, minWidth: 0, padding: '6px 8px', opacity: running && !active ? 0.6 : 1 }}
      >
        <Group gap={6} wrap="nowrap">
          <Text size="sm" truncate style={{ flex: 1, minWidth: 0 }} fw={active ? 600 : undefined}>
            {c.title}
          </Text>
          <Text size="xs" c="dimmed" style={{ flexShrink: 0, display: hover || menu ? 'none' : undefined }}>
            {relativeTime(c.updated_at)}
          </Text>
        </Group>
      </UnstyledButton>
      <Menu position="bottom-end" withinPortal opened={menu} onChange={setMenu}>
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`More for ${c.title}`} style={{ visibility: hover || menu ? 'visible' : 'hidden', flexShrink: 0, marginRight: 4 }}>
            <Icon d={DOTS} size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            onClick={() => {
              setDraft(c.title)
              setMode('rename')
            }}
          >
            Rename
          </Menu.Item>
          <Menu.Item color="red" disabled={running && active} onClick={() => setMode('delete')}>
            Delete
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Group>
  )
}

/** The history: New on top, then the conversations. Fills its parent's height and scrolls. */
export function ConversationList(p: ConversationListProps) {
  const { mine, others } = useMemo(() => groupConversations(p.conversations, p.pod), [p.conversations, p.pod])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const row = (c: ConversationSummary) => (
    <Row
      key={c.id}
      c={c}
      active={c.id === p.current}
      running={p.running}
      onOpen={() => {
        if (c.id !== p.current) p.onOpen(c)
      }}
      onRename={(t) => p.onRename(c.id, t)}
      onDelete={() => p.onDelete(c.id)}
    />
  )
  return (
    <Stack gap={0} h="100%" style={{ minHeight: 0 }} data-testid="conversation-list">
      <Box p={8} style={{ flexShrink: 0 }}>
        <Tooltip label="Wait for the agent to finish" disabled={!p.running} withArrow>
          <Button size="xs" variant="default" fullWidth justify="flex-start" leftSection={<Icon d={PLUS} />} onClick={p.onNew} disabled={p.running}>
            New
          </Button>
        </Tooltip>
      </Box>
      <ScrollArea style={{ flex: 1, minHeight: 0 }} px={6} pb={8}>
        {p.error ? (
          <Text size="xs" c="red" px={8} pb={6}>
            {p.error}
          </Text>
        ) : null}
        {mine.length === 0 && others.length === 0 ? (
          <Text size="xs" c="dimmed" px={8} py={4}>
            No conversations yet.
          </Text>
        ) : null}
        <Stack gap={1}>{mine.map(row)}</Stack>
        {others.map((g) => {
          const open = expanded.has(g.pod)
          return (
            <Box key={g.pod} mt={6}>
              <UnstyledButton
                aria-expanded={open}
                onClick={() =>
                  setExpanded((s) => {
                    const n = new Set(s)
                    if (open) n.delete(g.pod)
                    else n.add(g.pod)
                    return n
                  })
                }
                style={{ width: '100%', padding: '4px 8px' }}
              >
                <Group gap={4} wrap="nowrap">
                  <Box c="dimmed" style={{ display: 'flex' }}>
                    <Icon d={open ? CHEVRON_DOWN : CHEVRON_RIGHT} />
                  </Box>
                  <Text size="xs" fw={600} c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
                    {g.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {g.items.length}
                  </Text>
                </Group>
              </UnstyledButton>
              {open ? <Stack gap={1}>{g.items.map(row)}</Stack> : null}
            </Box>
          )
        })}
      </ScrollArea>
    </Stack>
  )
}

/** The history behind an icon, for a narrow chat column: the list opens over the chat and closes
 * when one is picked. */
export function ConversationsPopover(p: ConversationListProps) {
  const [opened, setOpened] = useState(false)
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal width={300}>
      <Popover.Target>
        <Tooltip label="Conversations" withArrow disabled={opened}>
          <ActionIcon variant="subtle" color="gray" aria-label="Conversations" onClick={() => setOpened((o) => !o)}>
            <Icon d={HISTORY_ICON} size={16} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <Box h={420}>
          <ConversationList
            {...p}
            onNew={() => {
              setOpened(false)
              p.onNew()
            }}
            onOpen={(c) => {
              setOpened(false)
              p.onOpen(c)
            }}
          />
        </Box>
      </Popover.Dropdown>
    </Popover>
  )
}
