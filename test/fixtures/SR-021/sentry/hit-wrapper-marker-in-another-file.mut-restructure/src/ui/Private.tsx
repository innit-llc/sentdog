import { HIDDEN_TEXT } from "./privacy";

export const Private = ({ children }: { children: unknown }) => (
  <div className={HIDDEN_TEXT}>{children as never}</div>
);
