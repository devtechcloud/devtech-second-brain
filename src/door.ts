import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"

/** Who may come in when the brain is on the internet. `key` is the SHA-256 of the key for AI tools, never the key itself. */
export type Door = { host: string; owner: string; key: string }

export const hashOf = (key: string) => createHash("sha256").update(key).digest("hex")

/** Shows whoever has the key that this is their brain, before they send it. A question is used once. */
export const proofOf = (hash: string, question: string) => createHmac("sha256", hash).update(question).digest("hex")

/** Azure signs people in before a request gets here, and takes these headers off anything that comes from outside. */
export const isOwner = (door: Door, headers: IncomingHttpHeaders) => headers["x-ms-client-principal-id"] === door.owner

export function hasKey(door: Door, headers: IncomingHttpHeaders): boolean {
  // Some AI tools can only send a key as x-api-key.
  const key = /^Bearer (\S+)$/i.exec(headers.authorization ?? "")?.[1] ?? headers["x-api-key"]
  return typeof key === "string" && !!key && timingSafeEqual(Buffer.from(hashOf(key)), Buffer.from(door.key))
}

/** Read the settings that Azure gives the app, and refuse to open without a sign-in in front. */
export function doorFrom(env: NodeJS.ProcessEnv): Door {
  const door = { host: env.WEBSITE_HOSTNAME ?? "", owner: env.SECOND_BRAIN_OWNER ?? "", key: env.SECOND_BRAIN_KEY_HASH ?? "" }
  if (env.WEBSITE_AUTH_ENABLED?.toLowerCase() !== "true") throw new Error("Azure's sign-in is off, so the notes stay closed.")
  if (!/^[a-z0-9.-]+$/.test(door.host)) throw new Error("WEBSITE_HOSTNAME is missing.")
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(door.owner)) throw new Error("SECOND_BRAIN_OWNER is not the ID of a person.")
  if (!/^[0-9a-f]{64}$/.test(door.key)) throw new Error("SECOND_BRAIN_KEY_HASH is not a SHA-256.")
  return door
}
