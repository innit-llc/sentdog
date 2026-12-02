'use client'

import * as Sentry from "@sentry/nextjs"
import { useEffect, type ReactNode } from "react"

export function AccountProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const account = { id: "a1", email: String(globalThis.accountEmail) }
    Sentry.setUser({
      id: account.id,
      email: account.email, // expect: ID-002 code
    })
  }, [])
  return <>{children}</>
}
