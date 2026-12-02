import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function Profile(props: { name: string; address: string }) {
  return (
    <section>
      <h2
        className="title"
        data-clarity-unmask="false" /* expect: SR-033 unresolved */
      >
        {props.name}
      </h2>
      <p>{props.address}</p>
    </section>
  );
}
