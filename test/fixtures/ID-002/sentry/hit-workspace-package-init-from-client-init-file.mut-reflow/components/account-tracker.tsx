"use client"
import * as Sentry from "@sentry/nextjs"
import { useEffect } from "react"
export function AccountTracker({ email }: { email: string }) {
  useEffect(
    () => {
      Sentry.setUser({
        email, // expect: ID-002 unresolved
      })
      Sentry.setContext("visit", {
        cookie: document.cookie, // expect: ER-003 unresolved
      })
    },
    [email],
  )
  return null
}
