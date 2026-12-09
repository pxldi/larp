// QUEST was called schnipsel until December 2026. Its boards were trackers of kind `schnipsel`, and the setup
// gave them the ids `schnipsel`, `schnipsel-2` …. Main moves trackers.json and the files to the new names
// (src/main/board/migrate.mts), the renderer moves its localStorage (src/renderer/src/lib/quest-rename.mts).
// Both use the id rule here, so a board keeps its unread marks, card order and tab.

export const OLD_KIND = 'schnipsel'

/** The id a tracker of the old kind gets: `schnipsel` → `quest`, `schnipsel-2` → `quest-2`. Any other id stays. */
export const renamedId = (id: string): string => id.replace(/^schnipsel(?=$|-\d+$)/, 'quest')
