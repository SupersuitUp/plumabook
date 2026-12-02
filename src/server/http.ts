// A refusal is an expected "no" with words a person can read; handle() turns it into a response.
export class Refusal extends Error {
  constructor(message: string, public status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 503 = 403) { super(message) }
}

// A refusal answers with its own status when that status is a 4xx or 5xx; one carrying anything else is a bug, and is
// answered as one: logged, an opaque 500.
const refusalStatus = (status: unknown): number | null =>
  status === undefined ? 403 : typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : null

// One error shape for every door: a Refusal's words and status, a bad JSON body as 400, anything else an opaque 500
// logged on the server. `isRefusal` ADDS the app's own refusals (its upload tickets and discussion store throw their
// own), so an error is never shown merely because it carries a status.
export async function handle(fn: () => Promise<Response>, isRefusal: (err: unknown) => boolean = () => false): Promise<Response> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof Refusal || isRefusal(err)) {
      const { message, status } = err as { message: string; status?: unknown }
      const code = refusalStatus(status)
      if (code !== null) return Response.json({ error: message }, { status: code })
    } else if (err instanceof SyntaxError) return Response.json({ error: 'bad request' }, { status: 400 })
    console.error(err)
    return Response.json({ error: 'something went wrong' }, { status: 500 })
  }
}

/** A request body that must be a JSON object: bad JSON, null, an array or a bare value is a plain 400, never a crash. */
export async function jsonObject<T extends object>(req: Request): Promise<T> {
  const b: unknown = await req.json().catch(() => { throw new Refusal('send the details as JSON', 400) })
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Refusal('send the details as a JSON object', 400)
  return b as T
}
