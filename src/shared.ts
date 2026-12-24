export type Role = "host" | "viewer" | "editor";
export interface Board {
  id: string;
  title: string;
  created: number;
  expires: number;
}
export interface Brief {
  prompt: string;
  tasks: string[];
  checked: boolean[];
  started: number | null;
  elapsed: number;
  closed: boolean;
}
export interface User {
  name: string;
}
export interface Person {
  name: string;
  id: string;
  role: Role;
  pending: boolean;
  guestUntil?: number;
}
export interface Peer {
  guest?: boolean;
  id: string;
  name: string;
  role: Role;
}
export function participantLabel(name: string, guest = false) {
  return guest ? name + " [Guest]" : name;
}
export interface Snapshot {
  id: string;
  time: number;
}
export const day = 86_400_000;
export const allowedTypes = [
  "rectangle",
  "ellipse",
  "diamond",
  "line",
  "arrow",
  "freedraw",
  "text",
  "frame",
];

export const boardIdPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export type RoomAction =
  | "join"
  | "delete"
  | "check"
  | "people"
  | "invite"
  | "access"
  | "timer"
  | "end"
  | "snapshot"
  | "download"
  | "member"
  | "renew";

export const heartbeatRequest = '{"type":"ping"}';
export const heartbeatReply = '{"type":"pong"}';
export type RoomEvent<T> =
  | { type: "init"; peer: Peer; board: Board; brief: Brief; elements: T[] }
  | { type: "peers"; peers: Peer[] }
  | { type: "pointer"; id: string; x: number; y: number }
  | { type: "brief"; brief: Brief }
  | { type: "patch" | "ack"; elements: T[] }
  | { type: "pong" };
