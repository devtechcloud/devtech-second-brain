import { createServer, request } from "node:http"
import type { AddressInfo } from "node:net"
import { type Door, hashOf } from "../src/door.ts"

export const OWNER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", KEY = "a-key-to-test-with"
export const DOOR: Door = { host: "test-brain.azurewebsites.net", owner: OWNER, key: hashOf(KEY) }

/** Stands where Azure's sign-in does. Whoever has the cookie `who=<id>` is signed in as that person. */
export function azure(port: number, { strips = true, signsIn = true, hear, login = "https://login.microsoftonline.com/x/oauth2/v2.0/authorize?client_id=app-1" }: { strips?: boolean; signsIn?: boolean; login?: string; hear?: (path: string, part: Buffer) => void } = {}): Promise<{ base: string; close: () => void }> {
  const server = createServer((req, res) => {
    const headers: Record<string, string | string[] | undefined> = { ...req.headers, host: DOOR.host }, path = URL.parse(req.url!, "http://x")?.pathname ?? "/", who = /who=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1]
    if (strips) for (const name of Object.keys(headers)) if (name.startsWith("x-ms-client-principal")) delete headers[name]
    if (path === "/.auth/logout") return void res.writeHead(302, { "set-cookie": "who=; Max-Age=0; Path=/", location: "/.auth/logout/complete" }).end()
    if (path === "/.auth/logout/complete") return void res.writeHead(200, { "content-type": "text/html" }).end("<h1>You have been signed out</h1>")
    if (path !== "/mcp" && signsIn) {
      if (!who) return void res.writeHead(302, { location: login }).end()
      Object.assign(headers, { "x-ms-client-principal-id": who, "x-ms-client-principal-idp": "aad" })
    }
    if (headers.origin === base) headers.origin = `https://${DOOR.host}`
    if (hear) req.on("data", part => hear(path, part))
    req.pipe(request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers }, back => { res.writeHead(back.statusCode!, back.headers); back.pipe(res) }).on("error", () => res.writeHead(502).end()))
  })
  let base = ""
  return new Promise(done => server.listen(0, "127.0.0.1", () => {
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    done({ base, close: () => { server.close(); server.closeAllConnections() } })
  }))
}

/** `fetch`, but the brain's address leads to the stand-in. */
export const through = (base: string): typeof fetch => (to, init) => fetch(String(to).replace(`https://${DOOR.host}`, base), init)
/** The port that a brain with a door listens on, which its address does not say. */
export const portOf = async (): Promise<number> => new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)) }) })
