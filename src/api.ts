import { boardFailureCode, type BoardFailureCode } from "./contracts";
import { boardIdPattern } from "./shared";
import type {
  Created,
  CreateBoard,
  Requests,
  Results,
  RoomArgs,
  RoomRequests,
  RoomResults,
} from "./contracts";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
export type { Account, BoardEntry, ClaimResult } from "./contracts";
export class ApiError extends Error {
  readonly status: number;
  readonly code?: BoardFailureCode;
  constructor(status: number, message: string, code?: BoardFailureCode) {
    super(message);
    this.status = status;
    this.code = code;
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
    const error = data as {
      message?: string;
      error?: string;
      code?: unknown;
    } | null;
    throw new ApiError(
      res.status,
      error?.message || error?.error || "Request failed. Please try again.",
      boardFailureCode(error?.code),
    );
  }
  return data as T;
}
export function api(path: "boards", body: CreateBoard): Promise<Created>;
export function api<K extends keyof Results>(
  path: K,
  ...args: Requests[K]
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
export function boardApi<K extends keyof RoomRequests>(
  ...args: RoomArgs<K>
): Promise<RoomResults<ExcalidrawElement>[K]>;
export function boardApi(path: string, body?: object, id = boardId) {
  return request("boards/" + id + "/" + path + guestQuery, body);
}

export async function hasAccess(id: string) {
  return (await boardApi("member", { lookupOnly: true }, id)).member;
}

// The room may have granted access before the response was lost.
export async function confirmAccessAfterError(id: string, error: unknown) {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500)
    throw error;
  if (!(await hasAccess(id).catch(() => false)))
    throw new Error(
      "Couldn’t confirm access. Check your connection and try joining again.",
    );
}
