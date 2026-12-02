import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

function Title(props: { text: string }) {
  return <h2 data-clarity-unmask="0">{props.text}</h2>; // expect: SR-033 unresolved
}

export function Profile(props: { name: string; address: string }) {
  return (
    <section>
      <Title text={props.name} />
      <p>{props.address}</p>
    </section>
  );
}
