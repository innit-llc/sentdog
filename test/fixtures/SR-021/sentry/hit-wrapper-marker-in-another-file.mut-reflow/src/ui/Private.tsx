import clsx from "clsx";
export function Private(props: { children: unknown; className?: string }) {
  return (
    <div
      className={clsx(
        "sentry-mask",
        props.className,
      )}
    >
      {props.children as never}
    </div>
  );
}
