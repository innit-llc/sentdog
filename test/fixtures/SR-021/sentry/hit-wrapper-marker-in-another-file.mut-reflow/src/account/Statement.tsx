import { Private } from "../ui/Private";
export function Statement() {
  return <Private><table><tbody><tr><td>balance</td></tr></tbody></table></Private>; // expect: SR-021 unresolved
}
