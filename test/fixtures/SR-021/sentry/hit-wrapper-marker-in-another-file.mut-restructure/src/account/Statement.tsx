import { Private } from "../ui/Private";

const Rows = () => <tbody><tr><td>balance</td></tr></tbody>; // expect: SR-021 unresolved

export function Statement() {
  return (
    <Private>
      <table><Rows /></table>
    </Private>
  );
}
