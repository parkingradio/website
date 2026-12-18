import createClient from 'openapi-fetch'
import type { ClientPathsWithMethod, FetchResponse, MethodResponse, ParamsOption, RequestBodyOption } from 'openapi-fetch'
import type { components, paths } from './schema'

// The API, typed by schema.d.ts, which is generated from the server's openapi.json (`npm run generate:api` at the root).
// Calls name an endpoint's path and get the types of what it accepts and returns, e.g.
//
//     const result = await api.PUT('/api/admin/features/{id}', { params: { path: { id } }, body: { enabled } })
//
// Requests that are multipart/form-data, e.g. with a photo, are sent with `bodySerializer: formData`, e.g.
//
//     const result = await api.POST('/api/admin/artists', { body: { artist, photo }, bodySerializer: formData })
//
// Calls never throw: they return the response with `ok: true` if it succeeded, or else the server's error, as the
// endpoint's schema says (see `ErrorOf`), with the response's HTTP `status`, e.g. to tell a 404 from a 503 when they
// give the same schema, or an `ApiError` for failures that never reach the server, which say so (see `Failure`). A
// request to a team endpoint that fails with 401 also tells `onSessionEnded`'s listeners, and one that fails with 403
// `onForbidden`'s.

// A schema of the API, by name, e.g. `Schema<'Feature'>`.
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name]

// A feature flag's id. While there are no flags, the API's `FeatureId` is a schema that nothing matches (`{"not": {}}`),
// which openapi-typescript makes `unknown` rather than `never`.
export type FeatureId = unknown extends Schema<'FeatureId'> ? never : Schema<'FeatureId'>

export type ApiError = Schema<'ApiError'>

// Why a request failed: the server's error, or, with `fromServer` set to false, what went wrong when the server didn't
// answer with one, e.g. because the network failed, or because a proxy in front of it refused the request. Pages that
// artists see show a message of their own then, since this one isn't meant for them.
export type Failure = ApiError & { fromServer?: false }

// The response of a request that succeeded, or else the server's error, an `Error` for the errors the endpoint describes,
// or a `Failure`.
export type Result<Data, Error = never> = (Data & { ok: true }) | (Error & { fromServer?: undefined; status: number }) | Failure

const client = createClient<paths>({
  // Absolute, since openapi-fetch builds a `Request`, which only accepts relative URLs in a browser, e.g. not in tests.
  baseUrl: globalThis.location.origin,
  // Both looked up for each request, so that tests can replace them (see mockFetch). `Request` is only called with `new`,
  // and the requests it makes are the environment's. A middleware that checks them against it would need a class.
  Request: function (input: RequestInfo | URL, init?: RequestInit) {
    return new globalThis.Request(input, init)
  } as unknown as typeof Request,
  fetch: (request) => globalThis.fetch(request),
})

type Client = typeof client
type Method = 'get' | 'put' | 'patch' | 'post' | 'delete'
export type PathsWith<M extends Method> = ClientPathsWithMethod<Client, M>
// A multipart/form-data body has to say that it's sent with `formData`, rather than as JSON.
type Serializer<Operation> = Operation extends { requestBody?: infer Body }
  ? [NonNullable<Body>] extends [never]
    ? unknown
    : NonNullable<Body> extends { content: { 'multipart/form-data': unknown } }
      ? { bodySerializer: typeof formData }
      : unknown
  : unknown
// What a request sends: its parameters, and its body.
export type Init<M extends Method, Path extends PathsWith<M>> = ParamsOption<paths[Path][M]> &
  RequestBodyOption<paths[Path][M]> &
  Serializer<paths[Path][M]>
// The init is optional when nothing in it is required, e.g. for a path without parameters.
export type InitParam<Init> = Record<string, never> extends Init ? [Init?] : [Init]
export type Data<M extends Method, Path extends PathsWith<M>> = MethodResponse<Client, M, Path>
// The errors an endpoint describes, e.g. the 409s of the sets' endpoints, with the other set.
export type ErrorOf<M extends Method, Path extends PathsWith<M>> =
  paths[Path][M] extends infer Operation extends Record<string | number, unknown>
    ? NonNullable<FetchResponse<Operation, unknown, `${string}/${string}`>['error']>
    : never
// What a request sends as its body, e.g. `Body<'post', '/api/admin/artists'>`.
export type Body<M extends Method, Path extends PathsWith<M>> = NonNullable<RequestBodyOption<paths[Path][M]>['body']>

const sessionEndedListeners = new Set<() => void>()

// Calls `listener` whenever a request to a team endpoint fails with 401, until the function it returns is called. Team
// endpoints, those under /api/admin/, only ever fail with 401 when there's no session (see
// docs/design/server/README.md), so this tells that the session ended, e.g. when it expired. Listeners are called
// before the request's promise resolves, and mustn't throw, since the request would then throw too.
export function onSessionEnded(listener: () => void): () => void {
  sessionEndedListeners.add(listener)
  return () => sessionEndedListeners.delete(listener)
}

const forbiddenListeners = new Set<(path: string) => void>()

// Calls `listener` with the endpoint's path, e.g. `/api/admin/team-members`, whenever a request to a team endpoint
// fails with 403, until the function it returns is called: the team member's role isn't one the endpoint is for, or,
// for a resident, the session isn't assigned to them (see docs/design/server/README.md), e.g. since their role changed.
// Listeners are called like `onSessionEnded`'s.
export function onForbidden(listener: (path: string) => void): () => void {
  forbiddenListeners.add(listener)
  return () => forbiddenListeners.delete(listener)
}

async function settle<Data>(
  request: Promise<{ data?: Data; error?: unknown; response: Response }>,
  path: string,
): Promise<Result<Data, ApiError>> {
  const admin = path.startsWith('/api/admin/')
  let settled: Awaited<typeof request>
  try {
    settled = await request
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), fromServer: false }
  }
  const { data, error, response } = settled
  if (response.ok) return { ...data, ok: true } as Data & { ok: true }
  // Outside the `try`, so that a listener that throws isn't taken for a request that failed.
  if (admin && response.status === 401) sessionEndedListeners.forEach((listener) => listener())
  if (admin && response.status === 403) forbiddenListeners.forEach((listener) => listener(path))
  // The server's error, with everything it has.
  const message = (error as Partial<ApiError> | undefined)?.error
  return typeof message === 'string'
    ? { ...(error as object), ok: false, error: message, status: response.status }
    : { ok: false, error: 'Erreur inconnue', fromServer: false }
}

function method<M extends Method>(name: M) {
  return <Path extends PathsWith<M>>(path: Path, ...[init]: InitParam<Init<M, Path>>) =>
    settle(client.request(name, path, init as never), path) as Promise<Result<Data<M, Path>, ErrorOf<M, Path>>>
}

export const api = { GET: method('get'), PUT: method('put'), PATCH: method('patch'), POST: method('post'), DELETE: method('delete') }

// Sends a body as multipart/form-data (see `api`): each of its fields as a part, files as they are, a list of files as a
// part for each, in order (none for an empty list), and anything else that isn't text, e.g. a profile, as JSON, in a field rather than a file.
// Fields that are undefined are left out. The browser sets the Content-Type, since it says where the parts start.
export function formData(body: Record<string, unknown>): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(body)) {
    if (value === undefined) continue
    if (Array.isArray(value) && value.every((item) => item instanceof Blob)) {
      for (const file of value) form.append(name, file)
    } else {
      form.append(name, value instanceof Blob ? value : typeof value === 'string' ? value : JSON.stringify(value))
    }
  }
  return form
}
