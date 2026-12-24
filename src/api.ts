import { boardIdPattern, type RoomAction } from "./shared";
import type { Board, Person, Snapshot, User } from "./shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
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
  updated: number;
  expires: number | null;
};
type Results = {
  me: Account;
  boards: BoardEntry[];
  claim: ClaimResult;
  "auth/sign-in/social": { url: string };
  "auth/sign-out": unknown;
};
type RoomResults = {
  member: { member: boolean };
  delete: { ok: true; pending: boolean };
  people: { people: Person[]; shots: Snapshot[] };
  invite: { code: string; id: string; name: string };
  download: ExcalidrawElement[];
};
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function request<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const error = data as { message?: string; error?: string } | null;
    throw new ApiError(
      res.status,
      error?.message || error?.error || "Request failed. Please try again.",
    );
  }
  return data as T;
}
export function api(path: "boards", body: object): Promise<{ id: string }>;
export function api<K extends keyof Results>(
  path: K,
  body?: object,
): Promise<Results[K]>;
export function api(path: string, body?: object) {
  return request(path, body);
}
export function boardIdFromPath(path: string) {
  const id = path.match(/^\/board\/([^/]+)\/?$/)?.[1];
  return id && boardIdPattern.test(id) ? id : undefined;
}
export const boardId = boardIdFromPath(location.pathname);
export const guestId =
  boardId && new URLSearchParams(location.search).get("guest");
export const guestQuery = guestId
  ? "?guest=" + encodeURIComponent(guestId)
  : "";
export const boardApi = <K extends RoomAction>(
  path: K,
  body?: object,
  id = boardId,
) =>
  request<K extends keyof RoomResults ? RoomResults[K] : { ok: boolean }>(
    "boards/" + id + "/" + path + guestQuery,
    body,
  );
