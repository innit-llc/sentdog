'use client'
import posthog from 'posthog-js'
import {useEffect, type ReactNode} from 'react'
export function AnalyticsProvider({children}: {children: ReactNode}) {
  useEffect(() => {
    posthog.init(
      'phc_fixtureKey0123456789abcdefghijklmnopqrstuv',
      {api_host: 'https://eu.i.posthog.com'},
    )
  }, [])
  return <>{children}</>
}
