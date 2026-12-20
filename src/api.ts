import { boardIdPattern, type RoomAction } from "./shared";
import type { Board, Person, Snapshot, User } from "./shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
export type Account = {
  user: User | null;
  local: boolean;
  google: boolean;
  email: boolean;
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
  claim: { count: number };
  "auth/sign-in/social": { url: string };
  "auth/link-social": { url: string };
  "auth/sign-out": unknown;
};
type RoomResults = {
  member: { member: boolean };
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
async function request<T>(
  path: string,
  body?: object,
  preview?: (link: string) => void,
): Promise<T> {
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
  const link = res.headers.get("X-Local-Mail");
  if (link) preview?.(link);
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
export function emailAuth(
  action:
    | "sign-up/email"
    | "sign-in/email"
    | "request-password-reset"
    | "reset-password",
  body: object,
  preview: (link: string) => void,
) {
  return request("auth/" + action, body, preview);
}
export function api(path: "boards", body: object): Promise<{ id: string }>;
export function api<K extends keyof Results>(
  path: K,
  body?: object,
): Promise<Results[K]>;
export function api(path: string, body?: object) {
  return request(path, body);
}
const id = location.pathname.match(/^\/board\/([^/]+)$/)?.[1];
export const boardId = id && boardIdPattern.test(id) ? id : undefined;
export const boardApi = <K extends RoomAction>(
  path: K,
  body?: object,
  id = boardId,
) =>
  request<K extends keyof RoomResults ? RoomResults[K] : { ok: boolean }>(
    "boards/" + id + "/" + path,
    body,
  );
