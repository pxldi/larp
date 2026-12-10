// Settings → General → Appearance: the zen mode switch, the same as the logo and Ctrl+.
import { PrefSwitch } from './ui'

export function ZenRow() {
  return (
    <PrefSwitch
      k="zen"
      label="Zen mode"
      text="The same layout in black and white, without badges, counters, tool rows or anything moving on its own. Ctrl . or a click on the logo switches it too."
    />
  )
}
