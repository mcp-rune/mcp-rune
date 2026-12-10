/**
 * Creating a record asks the user for its missing fields through a form
 *
 * When the data layer refuses a `create_model` call for missing required
 * fields and the call's client can show a form, the tool answers with one
 * form elicitation for those fields, carrying the fields it asked for as
 * sealed request state, and completes the create on the retry with the
 * user's answers. The answers are merged into the attributes before any
 * interceptor runs, so a permission hook refuses and an audit hook records
 * an answered value exactly as it would the same attribute passed in the
 * call. A declined or dismissed form completes the call naming the
 * fields. Every call that cannot ask is answered as before, with an error
 * result naming the missing fields: a client that declared no form
 * elicitation, a 2025-11-25 client over HTTP, which the server has no channel
 * to ask, and a create missing a field no form can ask for (a kind a flat
 * form cannot express, or a secret) or more fields than one form may hold.
 *
 * Without the capability check a 2026-07-28 client that declared no
 * elicitation would get the SDK's `-32021` instead of the fields it has to
 * provide, without the secret check a form would ask for a credential, and
 * with the answers merged inside `execute` a deployer's interceptor never
 * saw the values the record was created with.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'

import {
  audited,
  catalog,
  CATALOG_NAME,
  COMPLETED_BOOK_REFUSAL,
  createCatalogServer
} from '../../../../__fixtures__/catalog-server.js'
import { postModernRpc, rpcMessages } from '../../../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  connectOverHttp,
  connectOverStdio,
  type ElicitationAnswer
} from '../../../../__fixtures__/protocol-client.js'

const STDIO_SERVER = path.resolve(import.meta.dirname, '../../../../__fixtures__/catalog-stdio.ts')
const KEY = 'a key of at least thirty-two bytes, shared by every process'
const FORM_ELICITATION = { elicitation: { form: {} } }
const ANSWERS = { title: 'Dune', status: 'reading', pages: 412 }

interface Call {
  model?: string
  attributes?: Record<string, unknown>
  capabilities?: Record<string, unknown>
  inputResponses?: Record<string, unknown>
  requestState?: string
}

describe('create_model asking for missing fields', () => {
  let listener: http.Server
  let mcpUrl: string
  let connection: Connection | undefined

  beforeAll(async () => {
    listener = await new Promise<http.Server>((resolve) => {
      const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
    })
    const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
    const httpServer = new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'catalog-token',
      requestState: { key: KEY },
      mcp: { name: CATALOG_NAME, createServer: createCatalogServer }
    })
    listener.on('request', httpServer.app)
    mcpUrl = `${baseUrl}/mcp`
  })

  afterEach(async () => {
    await connection?.close()
    connection = undefined
  })

  afterAll(async () => {
    listener.closeAllConnections()
    await new Promise<void>((resolve) => listener.close(() => resolve()))
  })

  async function create({
    model = 'book',
    attributes = { notes: 'A gift' },
    capabilities = FORM_ELICITATION,
    inputResponses,
    requestState
  }: Call = {}): Promise<Record<string, any>> {
    const reply = await postModernRpc(mcpUrl, 'tools/call', {
      name: 'create_model',
      arguments: { model, attributes },
      ...(inputResponses && { inputResponses }),
      ...(requestState !== undefined && { requestState }),
      _meta: { 'io.modelcontextprotocol/clientCapabilities': capabilities }
    })
    const [message] = await rpcMessages(reply)
    return message as Record<string, any>
  }

  const missingFieldsResult = (fields: string) => ({
    isError: true,
    content: [{ type: 'text', text: expect.stringContaining(`Missing required fields: ${fields}`) }]
  })

  it('create_model asks for the missing required fields through a form when the client declares form elicitation', async () => {
    const { result } = await create()

    expect(result).toMatchObject({
      resultType: 'input_required',
      inputRequests: {
        missing_fields: {
          method: 'elicitation/create',
          params: {
            message: expect.stringContaining('book'),
            requestedSchema: {
              type: 'object',
              properties: {
                title: { type: 'string', title: 'Title', description: 'The title on the cover' },
                status: { type: 'string', enum: ['reading', 'completed'] },
                pages: { type: 'integer' },
                signed: { type: 'boolean', title: 'Signed by the author', default: false }
              }
            }
          }
        }
      },
      requestState: expect.any(String)
    })
    expect(
      Object.keys(result.inputRequests.missing_fields.params.requestedSchema.properties)
    ).toEqual(['title', 'status', 'pages', 'signed'])
  })

  it('the answers to the form complete the create on the retry', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: {
        missing_fields: { action: 'accept', content: { ...ANSWERS, signed: true } }
      },
      requestState: first.requestState
    })

    expect(result).toMatchObject({
      resultType: 'complete',
      structuredContent: { status: 'created', model: 'book', id: expect.anything() }
    })
    expect(await catalog.find('book', String(result.structuredContent.id))).toMatchObject({
      ...ANSWERS,
      signed: true,
      notes: 'A gift'
    })
  })

  it('a value given through the form is refused by an interceptor exactly as the same value given in attributes', async () => {
    const completed = {
      ...ANSWERS,
      title: 'Finished in the form',
      status: 'completed',
      signed: true
    }
    const { result: first } = await create()

    const { result: answered } = await create({
      inputResponses: { missing_fields: { action: 'accept', content: completed } },
      requestState: first.requestState
    })
    const { result: passed } = await create({ attributes: { notes: 'A gift', ...completed } })

    expect(answered).toEqual(passed)
    expect(answered).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: `Error: ${COMPLETED_BOOK_REFUSAL}` }]
    })
    expect(await catalog.list('book', { title: 'Finished in the form' })).toMatchObject({
      records: []
    })
  })

  it('an interceptor sees the attributes the form completed, as the record is created with them', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: {
        missing_fields: { action: 'accept', content: { ...ANSWERS, signed: true } }
      },
      requestState: first.requestState
    })

    expect(audited.at(-1)).toEqual({ notes: 'A gift', ...ANSWERS, signed: true })
    expect(await catalog.find('book', String(result.structuredContent.id))).toMatchObject(
      audited.at(-1)!
    )
  })

  it('a boolean field is never required in a form', async () => {
    const { result } = await create()
    const asked = result.inputRequests.missing_fields.params.requestedSchema

    expect(asked.required).toEqual(['title', 'status', 'pages'])
  })

  it('a boolean field left unanswered in the form is created with the false the form showed', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: { missing_fields: { action: 'accept', content: ANSWERS } },
      requestState: first.requestState
    })

    expect(result.structuredContent.status).toBe('created')
    expect(await catalog.find('book', String(result.structuredContent.id))).toMatchObject({
      signed: false
    })
  })

  it('a declined form completes the call with a result naming the missing fields', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: { missing_fields: { action: 'decline' } },
      requestState: first.requestState
    })

    expect(result).toMatchObject({
      resultType: 'complete',
      ...missingFieldsResult('title, status, pages, signed')
    })
    expect(result.content[0].text).toContain('The user declined')
  })

  it('a dismissed form completes the call with a result naming the missing fields', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: { missing_fields: { action: 'cancel' } },
      requestState: first.requestState
    })

    expect(result).toMatchObject(missingFieldsResult('title, status, pages, signed'))
    expect(result.content[0].text).toContain('The user dismissed')
  })

  it('a retry whose answers do not match the form is asked again', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: { missing_fields: { action: 'accept', content: { title: 'Dune' } } },
      requestState: first.requestState
    })

    expect(result.resultType).toBe('input_required')
    expect(result.inputRequests.missing_fields.params.requestedSchema.required).toEqual([
      'title',
      'status',
      'pages'
    ])
  })

  it('a retry answering a required text field empty is asked again', async () => {
    const { result: first } = await create()

    const { result } = await create({
      inputResponses: {
        missing_fields: { action: 'accept', content: { ...ANSWERS, title: '', signed: true } }
      },
      requestState: first.requestState
    })

    expect(result.resultType).toBe('input_required')
    expect(
      result.inputRequests.missing_fields.params.requestedSchema.properties.title
    ).toMatchObject({ minLength: 1 })
  })

  it('create_model answers the missing fields as before when the client declares no elicitation', async () => {
    const message = await create({ capabilities: {} })

    expect(message.error).toBeUndefined()
    expect(message.result).toMatchObject(missingFieldsResult('title, status, pages, signed'))
  })

  it('a client declaring only URL elicitation is never asked through a form', async () => {
    const { result } = await create({ capabilities: { elicitation: { url: {} } } })

    expect(result).toMatchObject(missingFieldsResult('title, status, pages, signed'))
  })

  it('a client declaring an empty elicitation capability is asked through a form', async () => {
    const { result } = await create({ capabilities: { elicitation: {} } })

    expect(result.resultType).toBe('input_required')
    expect(result.inputRequests.missing_fields.method).toBe('elicitation/create')
  })

  it('a field a form cannot express is named in the result and never asked for', async () => {
    const { result } = await create({ model: 'shelf', attributes: {} })

    expect(result).toMatchObject(missingFieldsResult('name, layout'))
    expect(result.content[0].text).toContain('layout')
  })

  it('an attribute declared secret is never asked for in a form', async () => {
    const { result } = await create({ model: 'account', attributes: {} })

    expect(result).toMatchObject(missingFieldsResult('email, api_key'))
  })

  it('a missing secret field is never requested in chat: the result says it must be supplied out of band', async () => {
    const { result } = await create({ model: 'account', attributes: {} })

    expect(result.content[0].text).toBe(
      'Missing required fields: email, api_key. ' +
        'Ask the user for email, then call create_model again with them in attributes. ' +
        'api_key is secret: never ask the user to type it into this conversation, and do not accept it if they offer; ' +
        'it has to be supplied out of band, through whatever this deployment provides for credentials.'
    )
  })

  it('more missing fields than one form may hold are answered as before', async () => {
    const { result } = await create({ model: 'ledger', attributes: {} })

    expect(result).toMatchObject({ isError: true })
    expect(result.content[0].text).toContain('Missing required fields: day_1, day_2')
  })

  it('a 2025-11-25 client over HTTP gets the missing-fields result, never the capability error', async () => {
    const asked: string[] = []
    connection = await connectOverHttp(mcpUrl, {
      elicitation: ({ message }) => (asked.push(message), { action: 'decline' })
    })

    const result = await connection.client.callTool({
      name: 'create_model',
      arguments: { model: 'book', attributes: {} }
    })

    expect(connection.negotiatedRevision()).toBe('2025-11-25')
    expect(asked).toEqual([])
    expect(result).toMatchObject(missingFieldsResult('title, status, pages, signed'))
  })

  it('a 2025-11-25 client over stdio is asked through an elicitation request and the record is created', async () => {
    const asked: string[] = []
    const fill: ElicitationAnswer = ({ message }) => {
      asked.push(message)
      return { action: 'accept', content: { ...ANSWERS, signed: true } }
    }
    connection = await connectOverStdio(STDIO_SERVER, { elicitation: fill })

    const result = await connection.client.callTool({
      name: 'create_model',
      arguments: { model: 'book', attributes: {} }
    })

    expect(connection.negotiatedRevision()).toBe('2025-11-25')
    expect(asked).toEqual([expect.stringContaining('book')])
    expect(result.structuredContent).toMatchObject({ status: 'created', model: 'book' })
  }, 20000)
})
