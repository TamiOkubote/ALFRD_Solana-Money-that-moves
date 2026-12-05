export interface ActivityEntry {
  id: number
  ok: boolean
  label: string
  detail: string
  sig?: string
}

/** Runs a wallet action and reports the result; resolves to the action result or undefined on failure. */
export type RunAction = <T>(label: string, action: () => Promise<T>, sigOf?: (result: T) => string) => Promise<T | undefined>
