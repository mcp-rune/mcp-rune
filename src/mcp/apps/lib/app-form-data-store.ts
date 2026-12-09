/**
 * The form-data store: form fields the model-form view collects for the
 * model to review and submit, in the Center-of-Control flow.
 *
 * The data is read by a later request than the one that collected it, so
 * the store lives once per process: `centerOfControlExtension` holds it and
 * provides it to every app tool's context under `FORM_DATA_STORE_KEY`,
 * beside the caller's `principal`. Each collected form gets a `formDataId`
 * the store mints; an entry is found only by the principal that collected it.
 *
 * `InMemoryAppFormDataStore` is the default. A deployer running several
 * nodes implements `AppFormDataStore` over shared storage and passes it as
 * `centerOfControlExtension({ formDataStore })`, keeping the same rules as
 * the selection store: handles of 128 random bits, one partition per
 * principal, entries dropped `FORM_DATA_TTL_MS` after they were written and
 * beyond `FORM_DATA_PER_PRINCIPAL`, oldest first.
 */

import { mintHandle, PrincipalEntries } from './principal-entries.js'

/** How long collected form data lives after it was written. */
export const FORM_DATA_TTL_MS = 30 * 60 * 1000

/** How many collected forms one principal holds; collecting one more drops the oldest. */
export const FORM_DATA_PER_PRINCIPAL = 100

export interface AppFormDataEntry {
  formDataId: string
  model: string
  fields: Record<string, unknown>
  mode: string
  createdAt: number
}

export interface AppFormDataInput {
  model: string
  fields?: Record<string, unknown>
  mode?: string
}

/**
 * Every method takes the caller's principal (`undefined` in token mode and
 * over stdio) and answers only from that principal's entries.
 */
export interface AppFormDataStore {
  /** Stores collected fields under a new `formDataId`. */
  set(principal: string | undefined, input: AppFormDataInput): Promise<AppFormDataEntry>
  get(principal: string | undefined, formDataId: string): Promise<AppFormDataEntry | undefined>
  /** The principal's live entries, oldest first. */
  list(principal: string | undefined): Promise<AppFormDataEntry[]>
}

export class InMemoryAppFormDataStore implements AppFormDataStore {
  private _entries = new PrincipalEntries<AppFormDataEntry>(
    FORM_DATA_TTL_MS,
    FORM_DATA_PER_PRINCIPAL
  )

  async set(
    principal: string | undefined,
    { model, fields, mode }: AppFormDataInput
  ): Promise<AppFormDataEntry> {
    const entry: AppFormDataEntry = {
      formDataId: mintHandle(),
      model,
      fields: fields ?? {},
      mode: mode ?? 'create',
      createdAt: Date.now()
    }
    this._entries.put(principal, entry.formDataId, entry)
    return entry
  }

  async get(
    principal: string | undefined,
    formDataId: string
  ): Promise<AppFormDataEntry | undefined> {
    return this._entries.get(principal, formDataId)
  }

  async list(principal: string | undefined): Promise<AppFormDataEntry[]> {
    return this._entries.list(principal)
  }
}
