import type { AppProps } from "next/app";
import { AccountProvider } from "../components/account-provider";

export default function App({ Component, pageProps }: AppProps) {
  return (
    <AccountProvider>
      <Component {...pageProps} />
    </AccountProvider>
  );
}
