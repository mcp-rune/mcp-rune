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
 * beyond `FORM_DATA_PER_PRINCIPAL`, oldest first, no more than
 * `PRINCIPALS_PER_STORE` principals, the one written to least recently
 * dropped first, and no form storing more than `FIELDS_PER_FORM` fields or
 * `FORM_DATA_BYTES` bytes of fields as JSON. A write past a bound is refused
 * with `StoreBoundError` and stores nothing.
 */

import { jsonBytes, mintHandle, PrincipalEntries, StoreBoundError } from './principal-entries.js'

/** How long collected form data lives after it was written. */
export const FORM_DATA_TTL_MS = 30 * 60 * 1000

/** How many collected forms one principal holds; collecting one more drops the oldest. */
export const FORM_DATA_PER_PRINCIPAL = 100

/**
 * How many fields one collected form stores. A form renders the fields its
 * form class names, tens for a model; a write naming more is refused with
 * `StoreBoundError`.
 */
export const FIELDS_PER_FORM = 256

/**
 * How many bytes one collected form's fields take as JSON: room for long
 * text fields, and below what one entry should cost a process holding a
 * hundred per principal. A write past it is refused with `StoreBoundError`.
 */
export const FORM_DATA_BYTES = 256 * 1024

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
  /**
   * Stores collected fields under a new `formDataId`. Rejects with
   * `StoreBoundError` when they pass `FIELDS_PER_FORM` or `FORM_DATA_BYTES`.
   */
  set(principal: string | undefined, input: AppFormDataInput): Promise<AppFormDataEntry>
  get(principal: string | undefined, formDataId: string): Promise<AppFormDataEntry | undefined>
  /** The principal's live entries, oldest first. */
  list(principal: string | undefined): Promise<AppFormDataEntry[]>
}

/** Throws `StoreBoundError` for fields past the form's bounds. */
function refuseFieldsPastBounds(fields: Record<string, unknown> | undefined): void {
  const count = Object.keys(fields ?? {}).length
  if (count > FIELDS_PER_FORM) {
    throw new StoreBoundError(
      'FIELDS_PER_FORM',
      FIELDS_PER_FORM,
      count,
      'A collected form stores a limited number of fields'
    )
  }
  const bytes = jsonBytes(fields ?? {})
  if (bytes > FORM_DATA_BYTES) {
    throw new StoreBoundError(
      'FORM_DATA_BYTES',
      FORM_DATA_BYTES,
      bytes,
      'A collected form stores a limited number of bytes of fields'
    )
  }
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
    refuseFieldsPastBounds(fields)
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
