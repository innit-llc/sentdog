import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function Banner(props: { title: string }) {
  return <h2 data-clarity-unmask="true">{props.title}</h2>;
}
