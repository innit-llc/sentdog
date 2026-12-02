export function Widget({ loaderUrl }: { loaderUrl: string }) {
  return <script async src={loaderUrl} />;
}
