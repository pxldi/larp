export type OmpDialogAnswer = string | boolean | null

export interface OmpDialog {
  id: string
  method: 'select' | 'confirm' | 'input' | 'editor'
  title: string
  message?: string
  options?: string[]
  approval?: boolean
  placeholder?: string
  prefill?: string
  secret?: boolean
}
