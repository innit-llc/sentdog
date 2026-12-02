import { Private } from "../ui/Private";

export function Statement() {
  return (
    <Private> {/* expect: SR-021 unresolved */}
      <table>
        <tbody>
          <tr><td>balance</td></tr>
        </tbody>
      </table>
    </Private>
  );
}
