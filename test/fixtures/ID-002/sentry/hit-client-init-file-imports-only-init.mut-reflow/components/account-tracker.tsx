"use client"
import * as Sentry from "@sentry/nextjs"
import { useEffect } from "react"
export function AccountTracker({ email }: { email: string }) {
  useEffect(
    () => {
      Sentry.setUser({
        email, // expect: ID-002 code
      })
      Sentry.setContext("visit", {
        cookie: document.cookie, // expect: ER-003 code
      })
    },
    [email],
  )
  return null
}
