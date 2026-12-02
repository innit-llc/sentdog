import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

function Name(props: { text: string; unmask: boolean }) {
  return <h2 data-clarity-unmask={props.unmask}>{props.text}</h2>; // expect: SR-033 unresolved
}

export function Profile(props: { name: string; showName: boolean }) {
  return <Name text={props.name} unmask={props.showName} />;
}
