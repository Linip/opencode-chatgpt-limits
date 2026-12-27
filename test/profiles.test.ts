import { describe, expect, test } from "bun:test"
import { loadProfileSources } from "../src/profiles"
import type { ProfileSource } from "../src/service"

interface FakeConnection {
  readonly type: "credential" | "env"
  readonly id?: string
  readonly name?: string
  readonly label?: string
  readonly method?: "key" | "oauth" | "external"
  readonly status?: { status: string }
  readonly experimental?: { identity?: string }
}

function fakeContext(options: {
  connections?: readonly FakeConnection[]
  active?: { type: "credential"; id: string } | { type: "env"; name: string }
  getError?: unknown
  activeError?: unknown
  resolve?: (connection: FakeConnection) => Promise<unknown>
}) {
  return {
    integration: {
      get: async () => {
        if (options.getError) throw options.getError
        return { data: { connections: options.connections ?? [] } }
      },
      connection: {
        active: async () => {
          if (options.activeError) throw options.activeError
          return options.active
        },
        resolve: async (connection: FakeConnection) => {
          if (options.resolve) return options.resolve(connection)
          return { type: "oauth", methodID: "chatgpt-browser", access: `token-${connection.id}` }
        },
      },
    },
  } as never
}

describe("loadProfileSources", () => {
  test("returns an empty list when the integration is not found", async () => {
    for (const error of [
      { _tag: "IntegrationNotFoundError" },
      { status: 404 },
      new Error("integration not found"),
    ]) {
      expect(await loadProfileSources(fakeContext({ getError: error }), { integrationId: "openai" })).toEqual([])
    }
  })

  test("rethrows unexpected integration lookup errors", async () => {
    await expect(loadProfileSources(fakeContext({ getError: new Error("storage exploded") }), { integrationId: "openai" })).rejects.toThrow(
      "storage exploded",
    )
  })

  test("maps credential and env connections, including inactive ones and active flags", async () => {
    const connections: FakeConnection[] = [
      {
        type: "credential",
        id: "cred_work",
        label: "  Work  ",
        method: "oauth",
      },
      {
        type: "credential",
        id: "cred_unnamed",
        experimental: { identity: "  Personal  " },
        method: "oauth",
      },
      {
        type: "credential",
        id: "cred_plain",
        method: "key",
      },
      { type: "env", name: "OPENAI_API_KEY" },
    ]
    const sources = await loadProfileSources(
      fakeContext({
        connections,
        active: { type: "credential", id: "cred_work" },
        resolve: async (connection) => {
          if (connection.id === "cred_plain") return { type: "key", key: "sk-test" }
          return { type: "oauth", methodID: "chatgpt-browser", access: `token-${connection.id}` }
        },
      }),
      { integrationId: "openai" },
    )
    expect(sources).toEqual([
      {
        id: "cred_work",
        label: "Work",
        active: true,
        connectionType: "credential",
        connectionMethod: "oauth",
        credential: { type: "oauth", methodID: "chatgpt-browser", access: "token-cred_work" },
      },
      {
        id: "cred_unnamed",
        label: "Personal",
        active: false,
        connectionType: "credential",
        connectionMethod: "oauth",
        credential: { type: "oauth", methodID: "chatgpt-browser", access: "token-cred_unnamed" },
      },
      {
        id: "cred_plain",
        label: "OpenAI",
        active: false,
        connectionType: "credential",
        connectionMethod: "key",
        credential: { type: "key", key: "sk-test" },
      },
      {
        id: "env:OPENAI_API_KEY",
        label: "OPENAI_API_KEY",
        active: false,
        connectionType: "env",
        envName: "OPENAI_API_KEY",
      },
    ] as ProfileSource[])
  })

  test("marks the active env connection and maps needs_auth without resolving", async () => {
    let resolved = 0
    const sources = await loadProfileSources(
      fakeContext({
        connections: [
          { type: "env", name: "OPENAI_API_KEY" },
          { type: "credential", id: "cred_expired", label: "Expired", method: "oauth", status: { status: "needs_auth" } },
        ],
        active: { type: "env", name: "OPENAI_API_KEY" },
        resolve: async () => {
          resolved += 1
          return { type: "oauth", methodID: "chatgpt-browser", access: "token" }
        },
      }),
      { integrationId: "openai" },
    )
    expect(resolved).toBe(0)
    expect(sources[0]).toMatchObject({ id: "env:OPENAI_API_KEY", active: true })
    expect(sources[1]).toMatchObject({
      id: "cred_expired",
      label: "Expired",
      active: false,
      resolveError: { code: "needs_auth" },
    })
    expect(sources[1]!.resolveError!.message).toContain("повторного входа")
    expect(sources[1]!.resolveError!.message).toContain("/connect")
  })

  test("maps null resolve results and thrown resolve errors to credential_unavailable", async () => {
    const sources = await loadProfileSources(
      fakeContext({
        connections: [
          { type: "credential", id: "cred_null", label: "Null", method: "oauth" },
          { type: "credential", id: "cred_throw", label: "Throw", method: "oauth" },
        ],
        resolve: async (connection) => {
          if (connection.id === "cred_null") return null
          throw new Error("vault sealed")
        },
      }),
      { integrationId: "openai" },
    )
    expect(sources.map((item) => item.resolveError?.code)).toEqual(["credential_unavailable", "credential_unavailable"])
    expect(sources[0]!.resolveError?.message).toContain("«Null»")
    expect(sources[1]!.resolveError?.message).toContain("«Throw»")
    expect(sources[1]!.resolveError?.message).not.toContain("vault sealed")
  })

  test("treats active lookup failures as no active connection", async () => {
    const sources = await loadProfileSources(
      fakeContext({
        connections: [{ type: "credential", id: "cred_work", label: "Work", method: "oauth" }],
        activeError: new Error("boom"),
      }),
      { integrationId: "openai" },
    )
    expect(sources[0]).toMatchObject({ id: "cred_work", active: false })
  })
})
