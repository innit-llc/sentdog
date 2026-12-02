"use client"
import posthog from "posthog-js"
import { useEffect } from "react"
export function SignedIn({ email }: { email: string }) {
  useEffect(
    () => {
      posthog.identify(email) // expect: ID-001 unresolved
    },
    [email],
  )
  return null
}
