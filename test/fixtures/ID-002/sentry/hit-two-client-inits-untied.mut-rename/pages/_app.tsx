import type { AppProps } from "next/app";
import "../lib/telemetry";
import { MemberProvider } from "../components/member-provider";

export default function App({ Component, pageProps }: AppProps) {
  return (
    <MemberProvider>
      <Component {...pageProps} />
    </MemberProvider>
  );
}
