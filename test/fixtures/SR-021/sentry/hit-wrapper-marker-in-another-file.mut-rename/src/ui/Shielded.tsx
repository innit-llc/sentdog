import clsx from "clsx";

export function Shielded(p: { children: unknown; extra?: string }) {
  return <div className={clsx("sentry-mask", p.extra)}>{p.children as never}</div>;
}
