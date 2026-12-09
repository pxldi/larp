// Settings → Keyboard shortcuts: the table in lib/shortcuts.ts, one group per part of the app.
import { Fragment } from 'react'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { usePref } from '@/lib/prefs'
import { type Keys, shortcutGroups } from '@/lib/shortcuts'
import { Group } from './ui'

export function Shortcuts() {
  // The send key is a setting; the list follows it.
  const send = usePref('composer.send')
  const groups = shortcutGroups(send === 'enter' ? ['Enter'] : ['Ctrl', 'Enter'])
  return (
    <div data-shortcuts>
      {groups.map((g) => (
        <Group key={g.title} title={g.title} text={g.text}>
          {g.items.map((s) => (
            <div key={s.label} className="flex items-center gap-4 px-3.5 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] text-fg">{s.label}</div>
                {s.note && <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">{s.note}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-fg-3">
                {s.keys.map((k, i) => (
                  <Fragment key={i}>
                    {i > 0 && <span>or</span>}
                    <Combo keys={k} />
                  </Fragment>
                ))}
              </div>
            </div>
          ))}
        </Group>
      ))}
    </div>
  )
}

function Combo({ keys }: { keys: Keys }) {
  return (
    <KbdGroup>
      {keys.map((k) => (
        <Kbd key={k} className="min-w-6 border border-line bg-surface-2 px-1.5 text-[11px] text-fg-2">
          {k}
        </Kbd>
      ))}
    </KbdGroup>
  )
}
