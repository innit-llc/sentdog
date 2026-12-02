import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function Profile(props: { name: string; showName: boolean }) {
  return (
    <h2
      data-clarity-unmask={props.showName} /* expect: SR-033 unresolved */
    >
      {props.name}
    </h2>
  );
}
