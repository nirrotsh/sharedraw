import type { Role } from "../src/shared";
export type Grant = {
  id: string;
  name: string;
  role: Role;
  user?: string;
  guestHours?: number;
  email?: string;
  digest?: string;
  expires?: number;
};
export const active = (grant: Grant, now: number) =>
  (grant.expires ?? Infinity) > now;
// Reserve guest names when issuing the code so pending invitations are distinguishable.
export function availableName(grants: Grant[], requested: string, now: number) {
  const taken = new Set(
    grants
      .filter((g) => (g.user || g.guestHours) && active(g, now))
      .map((g) => g.name.toLowerCase()),
  );
  let label = requested;
  for (let n = 2; taken.has(label.toLowerCase()); n++) {
    label =
      requested.slice(0, 35).replace(/[\uD800-\uDBFF]$/, "") + " (" + n + ")";
  }
  return label;
}
