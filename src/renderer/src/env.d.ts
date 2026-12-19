import type { SetupApi } from '../../../shared/setup'
import type { BoardApi } from '../../../shared/board'
import type { JiraApi } from '../../../shared/jira'
import type { AgentApi } from '../../../shared/app'
import type { FilesApi } from '../../../shared/files.mts'
import type { PagesApi } from '../../../shared/browser.mts'

declare global {
  interface Window {
    larp: AgentApi
    board: BoardApi
    setup: SetupApi
    jira: JiraApi
    files: FilesApi
    pages: PagesApi
  }
}

export {}
