// Every keyboard shortcut of the app in one table: Settings → Keyboard shortcuts lists it, and the palette and the
// side panel's launcher take their keys from it, so a key written in one place cannot drift from the others.
// The handlers stay where they are (App.tsx for the app-wide keys, the board, the chat, the composer, main for
// quit and zoom); a change to one of them belongs in this table too.

/** One key combination, as the keycaps show it: ['Ctrl', 'Shift', 'W']. */
export type Keys = string[]
export type Shortcut = { label: string; keys: Keys[]; note?: string }
export type ShortcutGroup = { title: string; text?: string; items: Shortcut[] }

const ARROWS = '← → ↑ ↓'

/** The keys the palette and the launcher show next to a command. */
export const KEYS = {
  palette: ['Ctrl', 'K'],
  settings: ['Ctrl', ','],
  newSession: ['Ctrl', 'N'],
  sidebar: ['Ctrl', 'B'],
  zen: ['Ctrl', '.'],
  splitRight: ['Ctrl', '\\'],
  splitDown: ['Ctrl', 'Shift', '\\'],
  maximize: ['Ctrl', 'Enter'],
  closePane: ['Ctrl', 'Shift', 'W'],
  closeTab: ['Ctrl', 'W'],
  nextTab: ['Ctrl', 'PgDn'],
  prevTab: ['Ctrl', 'PgUp'],
  tabLeft: ['Ctrl', 'Shift', 'PgUp'],
  tabRight: ['Ctrl', 'Shift', 'PgDn'],
  sideChanges: ['Ctrl', 'Shift', 'D'],
  sideBrowser: ['Ctrl', 'Shift', 'B'],
  sideFiles: ['Ctrl', 'Shift', 'F'],
  sideTerminal: ['Ctrl', '`']
} satisfies Record<string, Keys>

/** Keys as one short string for the palette: "Ctrl ⇧ W". */
export const keyText = (k: Keys): string => k.map((x) => (x === 'Shift' ? '⇧' : x === 'Enter' ? '↵' : x)).join(' ')

/** The whole list, in the order the settings page shows it. `send` is the composer's send key (a setting). */
export function shortcutGroups(send: Keys): ShortcutGroup[] {
  const enterSends = send.length === 1
  return [
    {
      title: 'App',
      items: [
        { label: 'Commands and sessions', keys: [KEYS.palette] },
        { label: 'Settings', keys: [KEYS.settings] },
        { label: 'New session', keys: [KEYS.newSession] },
        { label: 'Show or hide the sidebar', keys: [KEYS.sidebar] },
        { label: 'Zen mode on or off', keys: [KEYS.zen], note: 'A click on the logo does the same.' },
        { label: 'Zoom in', keys: [['Ctrl', '+']] },
        { label: 'Zoom out', keys: [['Ctrl', '-']] },
        { label: 'Reset the zoom', keys: [['Ctrl', '0']] },
        { label: 'Quit', keys: [['Ctrl', 'Q']] }
      ]
    },
    {
      title: 'Projects',
      text: 'Once there are projects. Ctrl with a digit stays the pane keys.',
      items: [
        { label: 'Show only project 1 to 9', keys: [['Alt', '1–9']], note: 'In the order of the chips above the sidebar.' },
        { label: 'Show all projects', keys: [['Alt', '0']], note: 'Esc does the same while the sidebar has the keyboard.' }
      ]
    },
    {
      title: 'Panes',
      items: [
        { label: 'Focus pane 1 to 9', keys: [['Ctrl', '1–9']] },
        { label: 'Focus the pane to the left, right, above or below', keys: [['Alt', ARROWS]] },
        { label: 'Split to the right', keys: [KEYS.splitRight] },
        { label: 'Split downwards', keys: [KEYS.splitDown] },
        { label: 'Maximize or restore the pane', keys: [KEYS.maximize], note: enterSends ? undefined : 'In the composer Ctrl Enter sends instead.' },
        { label: 'Close the pane', keys: [KEYS.closePane], note: 'Its sessions keep running.' }
      ]
    },
    {
      title: 'Tabs',
      text: 'In the focused pane. These work while the composer or the terminal has the keyboard.',
      items: [
        { label: 'Next tab', keys: [KEYS.nextTab, ['Ctrl', 'Tab']] },
        { label: 'Previous tab', keys: [KEYS.prevTab, ['Ctrl', 'Shift', 'Tab']] },
        { label: 'Move the tab to the left', keys: [KEYS.tabLeft] },
        { label: 'Move the tab to the right', keys: [KEYS.tabRight] },
        { label: 'Move the tab to the pane in that direction', keys: [['Alt', 'Shift', ARROWS]], note: 'The focus goes with it.' },
        { label: 'Close the tab', keys: [KEYS.closeTab], note: 'A middle click on a tab closes it too.' }
      ]
    },
    {
      title: 'Side panel',
      text: 'Of the session in the focused pane. The same key again hides it.',
      items: [
        { label: 'Changes', keys: [KEYS.sideChanges] },
        { label: 'Browser', keys: [KEYS.sideBrowser] },
        { label: 'Files', keys: [KEYS.sideFiles] },
        { label: 'Terminal', keys: [KEYS.sideTerminal] }
      ]
    },
    {
      title: 'Changes',
      text: 'In the side panel’s Changes, while it steps through commits.',
      items: [
        { label: 'Earlier commit', keys: [['←']] },
        { label: 'Later commit', keys: [['→']] }
      ]
    },
    {
      title: 'Pipeline log',
      text: 'In the search box of a job’s log.',
      items: [
        { label: 'Next match', keys: [['Enter']] },
        { label: 'Previous match', keys: [['Shift', 'Enter']] },
        { label: 'Clear the search', keys: [['Esc']] }
      ]
    },
    {
      title: 'Side panel browser',
      text: 'While a page has the keyboard.',
      items: [
        { label: 'Go to the address bar', keys: [['Ctrl', 'L']] },
        { label: 'Reload', keys: [['Ctrl', 'R'], ['F5']] },
        { label: 'Back', keys: [['Alt', '←']] },
        { label: 'Forward', keys: [['Alt', '→']] }
      ]
    },
    {
      title: 'Chat',
      items: [
        { label: 'Jump to the latest message', keys: [['End'], ['Ctrl', 'End']], note: 'With the chat clicked, not the composer.' },
        { label: 'Hide the Quote button over selected text', keys: [['Esc']] },
        { label: 'Open a link in your own browser', keys: [['Ctrl', 'Click'], ['Shift', 'Click'], ['Middle click']], note: 'A plain click opens a web page in the side panel.' }
      ]
    },
    {
      title: 'Composer',
      items: [
        { label: 'Send', keys: [send], note: 'Settings → Sessions → Send with.' },
        { label: 'New line', keys: [enterSends ? ['Shift', 'Enter'] : ['Enter']] },
        { label: 'Switch the permission mode', keys: [['Shift', 'Tab']] },
        { label: 'Stop the turn, or dismiss a question', keys: [['Esc']] },
        { label: 'Answer a question with that choice', keys: [['1–9']], note: 'While the composer is empty.' },
        { label: 'Pick a slash command', keys: [['↑ ↓']] },
        { label: 'Complete the slash command', keys: [['Tab'], ['Enter']] }
      ]
    },
    {
      title: 'Board',
      text: 'While the board has the keyboard, not a text field.',
      items: [
        { label: 'Move between tickets', keys: [[ARROWS]] },
        { label: 'Open the ticket', keys: [['Enter']] },
        { label: 'Open a ticket in a tab of its own', keys: [['Middle click']], note: 'On a card, a sub-task or a ticket link.' },
        { label: 'Pick up the ticket and drag it', keys: [['Space']], note: 'Then the arrows move it, Space or Enter drops it and Esc puts it back.' },
        { label: 'Move the ticket to column 1 to 9', keys: [['1–9']] },
        { label: 'Refresh', keys: [['R']] },
        { label: 'Show or hide the backlog', keys: [['B']] },
        { label: 'Clear the selection', keys: [['Esc']] },
        { label: 'Send a comment', keys: [['Ctrl', 'Enter']], note: 'In a ticket’s comment box.' },
        { label: 'Add the sub-task', keys: [['Enter']], note: 'In its title box; Esc cancels.' }
      ]
    },
    {
      title: 'Files',
      text: 'In the side panel’s file list. Typing a name filters it.',
      items: [
        { label: 'Move', keys: [['↑ ↓'], ['PgUp', 'PgDn'], ['Home', 'End']] },
        { label: 'Open or close a folder', keys: [['→'], ['←']] },
        { label: 'Open the file', keys: [['Enter']] },
        { label: 'Open its changes', keys: [['Shift', 'Enter']] },
        { label: 'Clear the filter', keys: [['Esc']] }
      ]
    },
    {
      title: 'Pictures',
      text: 'In the picture viewer.',
      items: [
        { label: 'Previous or next picture', keys: [['←'], ['→']] },
        { label: 'Zoom in or out', keys: [['+'], ['-']] },
        { label: 'Fit to the window', keys: [['0']] },
        { label: 'Actual size', keys: [['1']] },
        { label: 'Close', keys: [['Esc']] }
      ]
    },
    {
      title: 'Dragging',
      items: [{ label: 'Cancel the drag', keys: [['Esc']] }]
    }
  ]
}
