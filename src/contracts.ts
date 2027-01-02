import type { Board, Person, Snapshot, User } from "./shared";
const boardFailureCodes = [
  "quota",
  "creationExpired",
  "creationUnconfirmed",
  "unavailable",
  "invalidClaim",
  "claimUnconfirmed",
  "deletionUnconfirmed",
] as const;
export type BoardFailureCode = (typeof boardFailureCodes)[number];
export function boardFailureCode(value: unknown): BoardFailureCode | undefined {
  return boardFailureCodes.find((code) => code === value);
}
export type ApiFailure = { error: string; code?: BoardFailureCode };
type Empty = Record<string, never>;
export type CreateBoard = {
  title: string;
  temporary?: boolean;
} & (
  | { sourceId: string; includeDrawing?: boolean }
  | { prompt?: string; tasks?: string; drawing?: "eurovision" }
);
export type Created = { id: string };
export type Requests = {
  invitations: [];
  sharing: [];
  forget: [body: { email: string }];
  disconnect: [body: Empty];
  me: [];
  boards: [];
  claim: [body: { key: string }];
  "auth/sign-in/social": [body: { callbackURL: string }];
  "auth/link-social": [body: { callbackURL: string }];
  "auth/sign-out": [body: Empty];
};
type RoleChoice = "editor" | "viewer";
export type RoomRequests = {
  mail: { email: string; role: RoleChoice; resend?: string };
  respond: { id: string; accept: boolean };
  join: { code: string };
  member: { lookupOnly?: boolean };
  renew: { peer: string };
  check: { index: number; done: boolean };
  invite:
    | { role: RoleChoice; guest?: false }
    | { role: RoleChoice; guest: true; name: string; hours?: number };
  access: { id: string; role: RoleChoice | "remove" };
  download: { id: string };
  people: undefined;
  timer: Empty;
  end: Empty;
  snapshot: Empty;
  delete: Empty;
};
export type RoomArgs<K extends keyof RoomRequests> = {
  [P in K]: RoomRequests[P] extends undefined
    ? [path: P]
    : [path: P, body: RoomRequests[P], id?: string];
}[K];
export type Success = { ok: true };
export type Account = {
  user: User | null;
  google: boolean;
};
export type ClaimResult = {
  count: number;
  claimed: number;
  pending: number;
  unavailable: number;
};
export type BoardEntry = Omit<Board, "expires"> & {
  owner: string;
  role: "owner" | "editor" | "viewer";
  closed: boolean | null;
  updated: number | null;
  expires: number | null;
};
export type Results = {
  invitations: {
    id: string;
    board: string;
    sender: string;
    expiresInMs: number;
    role: RoleChoice;
  }[];
  sharing: { connected: boolean; email: string; recent: string[] };
  forget: Success;
  disconnect: Success;
  me: Account;
  boards: BoardEntry[];
  claim: ClaimResult;
  "auth/sign-in/social": { url: string };
  "auth/link-social": { url: string };
  "auth/sign-out": unknown;
};
export type RoomResults<Element> = {
  mail: Success;
  respond: Success;
  join: Success;
  renew: Success;
  check: Success;
  access: Success;
  timer: Success;
  end: Success;
  snapshot: Success;
  member: { member: boolean };
  delete: { ok: true; pending: boolean };
  people: { people: Person[]; shots: Snapshot[] };
  invite: { code: string; id: string; name: string };
  download: Element[];
};
