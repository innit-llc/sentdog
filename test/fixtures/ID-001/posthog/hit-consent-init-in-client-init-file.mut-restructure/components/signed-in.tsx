"use client";

import { useIdentify } from "../hooks/use-identify";

export function SignedIn({ email }: { email: string }) {
  useIdentify(email);
  return null;
}
