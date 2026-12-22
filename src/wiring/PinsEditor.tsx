import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Group, Paper, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, TextInput, UnstyledButton } from '@mantine/core'
import { ownerLabel, pinWarnings, type LaPin } from '../bus/PinStrip'
import { isSwitchedSupply, LA_CHANNEL_COUNT, SUPPLY_LABELS, SWITCHED_SUPPLIES, WIRING_ROLES, type DebugPort, type UartParity, type Wiring, type WiringFieldIssue, type WiringRole } from './model'
import {
  assignPin,
  PIN_ROLE_OPTIONS,
  pinPullDirs,
  pinUseChoice,
  pinViews,
  pullSwitchLabel,
  roleKind,
  setPinPull,
  SIGNAL_USE_LABELS,
  signalUse,
  updateSignal,
  type PinKind,
  type PinUseChoice,
  type PinView,
  type SignalUse,
} from './pins'
import { HelpTip } from '../help/HelpTip'
import { jtagWired, swdWired } from './transport'
import { MonitorsEditor } from './MonitorsEditor'

// The Pins editor: one wiring profile, pin by pin. The 14 LA pins in two rows, colored by what
// they carry, with a dot for a pull resistor that is on; click a pin to set what it is used for,
// its name and direction when it is a signal, its pull resistor, and the settings of its protocol
// (UART baud on the UART pins, and so on). The I/O voltage and supply the board is powered
// with sit above. Host-neutral and controlled: it reads `wiring` and reports each change as a patch.

export const PIN_KIND_COLORS: Record<PinKind, string> = { uart: 'blue', i2c: 'teal', swd: 'violet', jtag: 'indigo', spi: 'orange', signal: 'cyan' }
const PIN_KIND_LABELS: Record<PinKind, string> = { uart: 'UART', i2c: 'I2C', swd: 'SWD', jtag: 'JTAG', spi: 'SPI', signal: 'Signal' }
const PULL_UP_COLOR = 'var(--mantine-color-red-6)'
const PULL_DOWN_COLOR = 'var(--mantine-color-indigo-6)'
const UART_PARITIES = [
  { value: 'none', label: 'None' },
  { value: 'even', label: 'Even' },
  { value: 'odd', label: 'Odd' },
]
const BAUDS = ['9600', '19200', '38400', '57600', '115200', '230400', '460800', '921600', '1000000']

function PullDot({ dir, size = 7 }: { dir: 'up' | 'down'; size?: number }) {
  return (
    <Box
      component="span"
      aria-hidden
      style={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', background: dir === 'up' ? PULL_UP_COLOR : PULL_DOWN_COLOR }}
    />
  )
}

/** The fields of the profile that belong to a pin, for its error border. */
function pinFields(p: PinView): string[] {
  return p.users.map((u) => (u.kind === 'role' ? u.role : `signals[${u.index}]`))
}

function PinTile({ p, selected, error, warned, onClick }: { p: PinView; selected: boolean; error: boolean; warned: boolean; onClick: () => void }) {
  const color = p.kind ? PIN_KIND_COLORS[p.kind] : null
  const bad = error || p.users.length > 1
  return (
    <UnstyledButton
      onClick={onClick}
      aria-pressed={selected}
      data-testid={`pin-tile-${p.la}`}
      aria-label={`LA${p.la}: ${p.short}${p.pullDir ? `, pull-${p.pullDir} on` : ''}${warned ? ', warning' : ''}`}
      style={{
        position: 'relative',
        minWidth: 0,
        height: 46,
        padding: '3px 2px',
        borderRadius: 'var(--mantine-radius-sm)',
        textAlign: 'center',
        background: color ? `var(--mantine-color-${color}-light)` : 'var(--mantine-color-body)',
        color: color ? `var(--mantine-color-${color}-light-color)` : 'var(--mantine-color-dimmed)',
        border: `1px solid ${bad ? 'var(--mantine-color-red-6)' : color ? `var(--mantine-color-${color}-outline)` : 'var(--mantine-color-default-border)'}`,
        outline: selected ? '2px solid var(--mantine-primary-color-filled)' : undefined,
        outlineOffset: 1,
      }}
    >
      {warned ? (
        <Text c="orange.7" fw={700} style={{ position: 'absolute', top: 1, left: 4, fontSize: 10, lineHeight: '12px' }} aria-hidden>
          !
        </Text>
      ) : null}
      {p.pullDir ? (
        <Box style={{ position: 'absolute', top: 3, right: 4, lineHeight: 0 }}>
          <PullDot dir={p.pullDir} />
        </Box>
      ) : null}
      <Text fw={600} ff="monospace" style={{ fontSize: 11, lineHeight: '15px' }}>
        LA{p.la}
      </Text>
      <Text truncate style={{ fontSize: 10, lineHeight: '13px' }}>
        {p.users.length > 1 ? 'used twice' : p.short}
      </Text>
    </UnstyledButton>
  )
}

const NONE = 'none'
const SIGNAL = 'signal'

export function PinsEditor({
  wiring,
  onChange,
  errors,
  warnings,
  disabled,
  initialPin = 1,
  live,
  switchedSupplies,
}: {
  /** The profile, effective (defaults filled in). */
  wiring: Wiring
  /** One change to the profile, as a patch of its keys. */
  onChange: (patch: Partial<Wiring>) => void
  /** Field errors by profile key (uart_rx, signals[0].name, ...). */
  errors?: Map<string, string>
  warnings?: WiringFieldIssue[]
  disabled?: boolean
  initialPin?: number
  /** What the pod reports for each pin right now (la_pins), when the host reads it: warnings, live level, owner. */
  live?: LaPin[] | null
  /** The pod reports the hw fact `supply_3v3_1v8` (BenchPod v4): offer the 3.3 V and 1.8 V supplies as the board's power. */
  switchedSupplies?: boolean
  /** Deprecated and ignored. REF is output only. */
  vrefDut?: boolean
}) {
  const [sel, setSel] = useState(initialPin)
  const [picked, setPicked] = useState(false)
  // Until a pin is clicked, show the first one the pod has a warning for (the read can come later).
  const firstWarned = live?.find((x) => pinWarnings(x).length)?.la
  useEffect(() => {
    if (!picked && firstWarned) setSel(firstWarned)
  }, [picked, firstWarned])
  const liveOf = (la: number) => live?.find((x) => x.la === la)
  const pins = useMemo(() => pinViews(wiring), [wiring])
  const p = pins[Math.min(Math.max(sel, 1), LA_CHANNEL_COUNT) - 1]
  const fieldErr = (f: string) => errors?.get(f)
  const pinHasError = (v: PinView) => pinFields(v).some((f) => [...(errors?.keys() ?? [])].some((k) => k === f || k.startsWith(`${f}.`)))
  const kinds = useMemo(() => [...new Set(pins.map((x) => x.kind).filter((k): k is PinKind => !!k))], [pins])
  const anyPull = pins.some((x) => x.pullOn)

  const where = (role: WiringRole) => wiring[role]
  const useData = [
    { value: NONE, label: 'Not used' },
    ...PIN_ROLE_OPTIONS.map(({ role, label }) => {
      const at = where(role)
      return { value: role, label: at && at !== p.la ? `${label}, now on LA${at}` : label }
    }),
    { value: SIGNAL, label: 'Signal (a name of your own)' },
  ]
  const choice = pinUseChoice(p)
  const user = p.users[0]
  const sig = user?.kind === 'signal' ? user : null
  const role = user?.kind === 'role' ? user.role : null
  const kind = role ? roleKind(role) : null
  // The directions this pin can pull: the pod's answer when connected, else today's table.
  const pullDirs = pinPullDirs(p.pull, liveOf(p.la))
  const pullLabel = pullSwitchLabel(p.pull, pullDirs)
  const low = wiring.la_mv === 1800

  return (
    <Stack gap="sm">
      <Group gap="sm" grow wrap="nowrap" align="flex-start">
        <Select
          size="xs"
          label="I/O voltage"
          data={[
            { value: '0', label: 'Not set' },
            { value: '3300', label: '3.3 V' },
            { value: '1800', label: '1.8 V' },
            ...(switchedSupplies || wiring.la_mv === 5000 ? [{ value: '5000', label: '5 V' }] : []),
          ]}
          value={String(wiring.la_mv || 0)}
          onChange={(v) => v != null && onChange({ la_mv: Number(v) || undefined })}
          allowDeselect={false}
          error={fieldErr('la_mv')}
          description={
            wiring.la_mv ? undefined : (
              <Text component="span" size="xs" c="orange.8">
                Set your board&apos;s: the pod needs it before it uses the pins
              </Text>
            )
          }
          disabled={disabled}
        />
        <Select
          size="xs"
          label="Supply"
          description="Used by power commands. Activating a profile does not start main power."
          data={[
            { value: '', label: 'Not set' },
            { value: '5v', label: SUPPLY_LABELS['5v'] },
            { value: 'external', label: SUPPLY_LABELS.external },
            // Only on a pod that has them (or when the profile already names one, so it shows).
            ...(switchedSupplies || isSwitchedSupply(wiring.supply) ? SWITCHED_SUPPLIES.map((r) => ({ value: r, label: SUPPLY_LABELS[r] })) : []),
          ]}
          value={wiring.supply || ''}
          onChange={(v) => v != null && onChange({ supply: (v || undefined) as Wiring['supply'] })}
          allowDeselect={false}
          error={fieldErr('supply')}
          disabled={disabled}
        />
      </Group>

      {(switchedSupplies || wiring.j1_3v3 || wiring.j1_1v8 || wiring.can_enabled) && (
        <Stack gap="xs">
          <Text size="xs">I/O voltage also drives REF (J1.21). Keep it disconnected from DUT supplies. Leaving voltage unset disables REF on v4.1.</Text>
          <Group gap={4}>
            <Text size="xs" fw={600}>When active and on every boot</Text>
            <HelpTip label="both supplies on" docs="/docs/benchpod-pinout?board=stacked#j1-both">
              The pod keeps only one of the 3.3 V and 1.8 V outputs on at a time. Turn on both here if your board needs both.
            </HelpTip>
          </Group>
          <Switch size="xs" label="3.3 V output · J1.17" checked={wiring.j1_3v3} disabled={disabled} onChange={e => onChange({ j1_3v3: e.currentTarget.checked })} />
          <Switch size="xs" label="1.8 V output · J1.18" checked={wiring.j1_1v8} disabled={disabled} onChange={e => onChange({ j1_1v8: e.currentTarget.checked })} />
          <Switch size="xs" label="CAN ready · J1.19–20" description="v4.1 leaves standby. Starting CAN also wakes it automatically." checked={wiring.can_enabled} disabled={disabled} onChange={e => onChange({ can_enabled: e.currentTarget.checked })} />
        </Stack>
      )}
      {wiring.vref === 'dut' && (
        <Alert color="red">J1.21 is VREF OUT only. Disconnect any DUT supply before clearing this legacy setting.
          <button type="button" disabled={disabled} onClick={() => onChange({ vref: null })}>Remove external reference setting</button>
        </Alert>
      )}

      <SimpleGrid cols={7} spacing={4} verticalSpacing={4}>
        {pins.map((x) => (
          <PinTile
            key={x.la}
            p={x}
            selected={x.la === p.la}
            error={pinHasError(x)}
            warned={(() => {
              const l = liveOf(x.la)
              return !!l && pinWarnings(l).length > 0
            })()}
            onClick={() => {
              setPicked(true)
              setSel(x.la)
            }}
          />
        ))}
      </SimpleGrid>
      <Group gap={10} wrap="wrap">
        {kinds.map((k) => (
          <Group key={k} gap={4} wrap="nowrap">
            <Box w={10} h={10} style={{ borderRadius: 2, background: `var(--mantine-color-${PIN_KIND_COLORS[k]}-light)`, border: `1px solid var(--mantine-color-${PIN_KIND_COLORS[k]}-outline)` }} />
            <Text size="xs" c="dimmed">
              {PIN_KIND_LABELS[k]}
            </Text>
          </Group>
        ))}
        {anyPull || kinds.length ? (
          <>
            <Group gap={4} wrap="nowrap">
              <PullDot dir="up" />
              <Text size="xs" c="dimmed">
                pull-up on
              </Text>
            </Group>
            <Group gap={4} wrap="nowrap">
              <PullDot dir="down" />
              <Text size="xs" c="dimmed">
                pull-down on
              </Text>
            </Group>
          </>
        ) : null}
      </Group>

      <Paper withBorder radius="md" p="sm">
        <Stack gap="xs">
          <Text fw={600} size="sm">
            LA{p.la}
            {p.users.length === 1 ? ` · ${p.short}` : ''}
          </Text>
          {(() => {
            const l = liveOf(p.la)
            if (!l) return null
            const warns = pinWarnings(l)
            const level = typeof l.level === 'number' ? (l.level ? 'high' : 'low') : null
            return (
              <Stack gap={2} data-testid="pin-live">
                <Text size="xs" c="dimmed">
                  On the pod now: {ownerLabel(l)}
                  {level ? `, ${level}` : ''}
                  {l.pull_on ? `, pull-${l.pull === 'down' ? 'down' : 'up'} on` : ''}
                </Text>
                {warns.map((w) => (
                  <Text key={w} size="xs" c="orange.8">
                    {w}
                  </Text>
                ))}
              </Stack>
            )
          })()}
          {p.users.length > 1 ? (
            <Alert color="red" variant="light" p="xs">
              <Text size="xs">
                LA{p.la} is used for {p.users.map((u) => u.label).join(' and ')}. A pin carries one signal: pick what it&apos;s used for.
              </Text>
            </Alert>
          ) : null}
          <Select
            size="xs"
            label="Used for"
            data={useData}
            value={p.users.length > 1 ? null : choice}
            placeholder="Pick one"
            onChange={(v) => v && onChange(assignPin(wiring, p.la, v as PinUseChoice))}
            allowDeselect={false}
            error={role ? fieldErr(role) : undefined}
            disabled={disabled}
            comboboxProps={{ withinPortal: true }}
            maxDropdownHeight={320}
          />

          {sig && p.users.length === 1 ? (
            <>
              <TextInput
                size="xs"
                label="Name"
                description={`Captures label the pin with it, and the SDK finds it: bp.signal("${sig.signal.name || 'NAME'}").`}
                value={sig.signal.name}
                maxLength={32}
                onChange={(e) => onChange(updateSignal(wiring, sig.index, { name: e.currentTarget.value }))}
                error={fieldErr(`signals[${sig.index}].name`) ?? fieldErr(`signals[${sig.index}].la`)}
                disabled={disabled}
              />
              <Select
                size="xs"
                label="The pod"
                data={(Object.keys(SIGNAL_USE_LABELS) as SignalUse[]).map((u) => ({ value: u, label: SIGNAL_USE_LABELS[u] }))}
                value={signalUse(sig.signal)}
                onChange={(v) => v && onChange(updateSignal(wiring, sig.index, { use: v as SignalUse }))}
                allowDeselect={false}
                disabled={disabled}
              />
            </>
          ) : null}

          {kind === 'uart' ? (
            <Select
              size="xs"
              label="Baud (both UART pins)"
              data={BAUDS.includes(String(wiring.uart_baud)) ? BAUDS : [...BAUDS, String(wiring.uart_baud)]}
              value={String(wiring.uart_baud)}
              onChange={(v) => v && onChange({ uart_baud: Number(v) })}
              allowDeselect={false}
              searchable
              error={fieldErr('uart_baud')}
              disabled={disabled}
            />
          ) : null}
          {kind === 'uart' ? (
            <Select
              size="xs"
              label="Parity"
              data={UART_PARITIES}
              value={wiring.uart_parity}
              onChange={(v) => v && onChange({ uart_parity: v as UartParity })}
              allowDeselect={false}
              error={fieldErr('uart_parity')}
              disabled={disabled}
            />
          ) : null}
          {kind === 'uart' ? (
            <Select
              size="xs"
              label="Stop bits"
              data={['1', '2']}
              value={String(wiring.uart_stop_bits)}
              onChange={(v) => v && onChange({ uart_stop_bits: v === '2' ? 2 : 1 })}
              allowDeselect={false}
              error={fieldErr('uart_stop_bits')}
              disabled={disabled}
            />
          ) : null}
          {kind === 'i2c' ? (
            <TextInput
              size="xs"
              label="Emulated sensor address"
              description="The 7-bit address the Sensors tab answers on."
              placeholder="0x76"
              value={wiring.i2c_addr}
              onChange={(e) => onChange({ i2c_addr: e.currentTarget.value })}
              error={fieldErr('i2c_addr')}
              disabled={disabled}
            />
          ) : null}
          {(kind === 'swd' || kind === 'jtag') && swdWired(wiring) && jtagWired(wiring) ? (
            <Group gap={4} align="flex-end" wrap="nowrap">
              <Select
                size="xs"
                style={{ flex: 1 }}
                label="Debug port"
                data={[
                  { value: 'auto', label: 'Auto' },
                  { value: 'swd', label: 'SWD' },
                  { value: 'jtag', label: 'JTAG' },
                ]}
                value={wiring.debug_port ?? 'auto'}
                onChange={(v) => v && onChange({ debug_port: v === 'swd' || v === 'jtag' ? (v as DebugPort) : null })}
                allowDeselect={false}
                error={fieldErr('debug_port')}
                disabled={disabled}
              />
              <HelpTip label="debug port" docs="/docs/benchpod-targets/jtag#automatic-choice">
                Which port flashing uses when both the SWD and the JTAG pins are wired. Auto picks JTAG only for chips that
                have no SWD.
              </HelpTip>
            </Group>
          ) : null}
          {kind === 'swd' ? (
            <>
              <TextInput
                size="xs"
                label="OpenOCD target"
                placeholder="target/stm32f4x.cfg"
                value={wiring.swd_target}
                maxLength={128}
                onChange={(e) => onChange({ swd_target: e.currentTarget.value })}
                error={fieldErr('swd_target')}
                disabled={disabled}
              />
              <Switch
                size="xs"
                label="The board's reset is wired to the pod's reset pin"
                checked={wiring.swd_nreset}
                onChange={(e) => onChange({ swd_nreset: e.currentTarget.checked })}
                disabled={disabled}
              />
            </>
          ) : null}

          {pullLabel ? (
            <Stack gap={4}>
              {pullDirs.length > 1 ? (
                <Group gap="xs" wrap="nowrap">
                  <Text size="xs">Pull resistor{p.pull.ohms ? ` (${p.pull.ohms})` : ''}</Text>
                  <SegmentedControl
                    size="xs"
                    aria-label={`LA${p.la} pull`}
                    data={[{ value: 'off', label: 'Off' }, ...pullDirs.map((d) => ({ value: d, label: d === 'up' ? 'Up' : 'Down' }))]}
                    value={p.pullDir ?? 'off'}
                    onChange={(v) => onChange(setPinPull(wiring, p.la, v === 'up' || v === 'down' ? v : null))}
                    disabled={disabled}
                  />
                </Group>
              ) : (
                <Switch
                  size="xs"
                  label={
                    <Group gap={6} wrap="nowrap">
                      <span>{pullLabel}</span>
                      <PullDot dir={pullDirs[0]} />
                    </Group>
                  }
                  checked={p.pullDir === pullDirs[0]}
                  onChange={(e) => onChange(setPinPull(wiring, p.la, e.currentTarget.checked ? pullDirs[0] : null))}
                  error={fieldErr('pulls')}
                  disabled={disabled}
                />
              )}
              <Text size="xs" c="dimmed">
                {low ? (
                  'Off at 1.8 V I/O.'
                ) : (
                  <>
                    {wiring.pulls === null ? 'Not set by this profile.' : 'Set when the board powers on.'}{' '}
                    <HelpTip label="pull resistors" docs="/docs/benchpod-pinout">
                      Powering the board on with this profile pulls the pins it lists up or down and switches the other pull
                      resistors off. The pod picks the resistor. A profile that lists none leaves them as they are. They work at
                      3.3 V I/O only.
                    </HelpTip>
                  </>
                )}
              </Text>
            </Stack>
          ) : (
            <Text size="xs" c="dimmed">
              No pull resistor on this pin.
            </Text>
          )}
        </Stack>
      </Paper>

      <MonitorsEditor wiring={wiring} onChange={onChange} errors={errors} disabled={disabled} />

      {warnings?.length ? (
        <Stack gap={2}>
          {warnings.map((w) => (
            <Text key={w.field + w.message} size="xs" c="orange">
              {pinOf(wiring, w.field)}: {w.message}
            </Text>
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}

/** "LA7" for a role key the profile has on a pin, else the field itself. */
function pinOf(w: Wiring, field: string): string {
  if ((WIRING_ROLES as readonly string[]).includes(field)) {
    const la = w[field as WiringRole]
    if (la) return `LA${la}`
  }
  return field === 'pulls' ? 'Pull resistors' : field
}
