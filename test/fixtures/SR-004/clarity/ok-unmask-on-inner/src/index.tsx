import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function Layout(props: { children: unknown }) {
  return (
    <html lang="en">
      <body>
        <header data-clarity-unmask="true">Store</header>
        {props.children as never}
      </body>
    </html>
  );
}
