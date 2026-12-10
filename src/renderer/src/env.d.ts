import type { SetupApi } from '../../../shared/setup'
import type { ForgeApi } from '../../../shared/forge.mts'
import type { BoardApi } from '../../../shared/board'
import type { ExtApi } from '../../../shared/extensions.mts'
import type { JiraApi } from '../../../shared/jira'
import type { AgentApi } from '../../../shared/app'
import type { FilesApi } from '../../../shared/files.mts'
import type { ReviewsApi } from '../../../shared/review.mts'
import type { PagesApi } from '../../../shared/browser.mts'
import type { WebAppsApi } from '../../../shared/webapps.mts'
import type { VaultApi } from '../../../shared/vault.mts'

declare global {
  interface Window {
    larp: AgentApi
    forge: ForgeApi
    board: BoardApi
    setup: SetupApi
    jira: JiraApi
    ext: ExtApi
    files: FilesApi
    reviews: ReviewsApi
    pages: PagesApi
    webapps: WebAppsApi
    vault: VaultApi
  }
}

export {}
