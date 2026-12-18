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
  email: string;
  host: boolean;
}
export interface Person {
  email: string;
  role: Role;
  pending: boolean;
}
export interface Peer {
  id: string;
  name: string;
  role: Role;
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
