import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

function Root(props: { children: unknown }) {
  return <html data-clarity-unmask="">{props.children as never}</html>; // expect: SR-004 unresolved
}

export function Layout(props: { children: unknown }) {
  return <Root>{null}</Root>;
}
