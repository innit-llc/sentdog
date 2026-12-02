import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function AccountCard(props: { title: string; visible: boolean }) {
  return <h2 data-clarity-unmask={props.visible}>{props.title}</h2>; // expect: SR-033 unresolved
}
