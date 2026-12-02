import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function RootShell(props: { children: unknown }) {
  return (
    <html lang="en">
      <body data-clarity-unmask="true">{props.children as never}</body> {/* expect: SR-004 unresolved */}
    </html>
  );
}
