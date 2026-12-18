import { boardIdPattern, type RoomAction } from "./shared";
import type { Board, Person, Snapshot, User } from "./shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
type Results = {
  me: { user: User | null; local: boolean };
  boards: Board[];
  "auth/email-otp/send-verification-otp": { code?: string };
  "auth/sign-in/email-otp": unknown;
  "auth/sign-out": unknown;
};
type RoomResults = {
  member: { member: boolean };
  people: { people: Person[]; shots: Snapshot[] };
  invite: { secret: string };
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
const id = location.pathname.match(/^\/board\/([^/]+)$/)?.[1];
export const boardId = id && boardIdPattern.test(id) ? id : undefined;
export const boardApi = <K extends RoomAction>(path: K, body?: object) =>
  request<K extends keyof RoomResults ? RoomResults[K] : { ok: boolean }>(
    "boards/" + boardId + "/" + path,
    body,
  );
export const invite = location.hash.slice(1);
if (invite) history.replaceState(null, "", location.pathname);
