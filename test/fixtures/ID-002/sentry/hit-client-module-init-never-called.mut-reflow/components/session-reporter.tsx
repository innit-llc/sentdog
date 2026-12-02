'use client'
import * as Sentry from '@sentry/nextjs'
import {useEffect} from 'react'
import {MONITORING_RELEASE} from './monitoring-boot'
export function SessionReporter({email}: {email: string}) {
  useEffect(() => {
    Sentry.setUser({
      email, // expect: ID-002 unresolved
    })
    Sentry.setContext('session', {
      cookie: document.cookie, // expect: ER-003 unresolved
      release: MONITORING_RELEASE,
    })
  }, [email])
  return null
}
