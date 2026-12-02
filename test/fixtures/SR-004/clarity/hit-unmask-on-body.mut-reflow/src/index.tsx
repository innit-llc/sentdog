import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function Layout(props: { children: unknown }) {
  return (
    <html lang="en">
      <body
        className="app"
        data-clarity-unmask="false" /* expect: SR-004 unresolved */
      >
        {props.children as never}
      </body>
    </html>
  );
}
