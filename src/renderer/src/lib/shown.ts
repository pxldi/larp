// Whether the tab a component sits in is the one its pane shows. A pane keeps its recently shown session tabs
// mounted but hidden, so a switch back shows them at once; while hidden they hold still.
import { createContext, useContext } from 'react'

export const Shown = createContext(true)

/** False inside a tab its pane keeps hidden: timers and live updates there can wait until it shows again. */
export const useShown = (): boolean => useContext(Shown)
