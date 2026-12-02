import clsx from "clsx";

export function Statement(props: { wide?: boolean }) {
  return (
    <section className={clsx("sentry-mask", props.wide && "wide")}>
      <table><tbody><tr><td>balance</td></tr></tbody></table>
    </section>
  );
}
