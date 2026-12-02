import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function AccountCard(props: { name: string; address: string }) {
  return (
    <section>
      <h2 data-clarity-unmask="false">{props.name}</h2> {/* expect: SR-033 unresolved */}
      <p>{props.address}</p>
    </section>
  );
}
