import { useEffect, useState } from "react";
import { CaptureUpdateAction, restoreElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  Collaborator,
  SocketId,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement as Shape } from "@excalidraw/excalidraw/element/types";
import { allowedTypes, type Board, type Brief, type Peer } from "./shared";
import { boardId } from "./api";
type Info = { board: Board; brief: Brief; peer: Peer };
function newer(e: Shape, old?: Shape) {
  return (
    !old ||
    e.version > old.version ||
    (e.version === old.version && e.versionNonce < old.versionNonce)
  );
}
export function useRoom(editor: ExcalidrawImperativeAPI | null) {
  const [info, setInfo] = useState<Info>(),
    [peers, setPeers] = useState<Peer[]>([]),
    [status, setStatus] = useState("Connecting…"),
    [failure, setFailure] = useState(""),
    [warning, setWarning] = useState("");
  const [sendPointer, setSendPointer] =
    useState<(p: { pointer: { x: number; y: number } }) => void>();
  useEffect(() => {
    if (!editor) return;
    const remote = new Map<string, Shape>(),
      dirty = new Map<string, Shape>(),
      pending = new Map<string, Shape>();
    const cursors = new Map<SocketId, Collaborator>();
    let self: string,
      socket: WebSocket,
      active = false,
      disposed = false,
      editable = false,
      attempts = 0,
      timer = 0,
      lastPointer = 0,
      first = true,
      inflight = 0;
    function update() {
      const elements = [...remote.values()].sort((a, b) =>
        a.index < b.index
          ? -1
          : a.index > b.index
            ? 1
            : a.id.localeCompare(b.id),
      );
      editor!.updateScene({
        // The editor can mutate a shape in place during a gesture. Keep the version baseline independent.
        elements: structuredClone(elements),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
    function flush() {
      if (!active || !editable || socket.readyState !== 1 || !dirty.size)
        return;
      const elements = [...dirty.values()];
      for (const e of elements) pending.set(e.id, e);
      dirty.clear();
      socket.send(JSON.stringify({ type: "patch", elements }));
      inflight++;
      setStatus("Saving…");
    }
    const interval = window.setInterval(flush, 80);
    const unsubscribe = editor.onChange((elements) => {
      if (!editable || !active) return;
      for (const e of elements as Shape[]) {
        if (!newer(e, remote.get(e.id))) continue;
        if (!allowedTypes.includes(e.type) || e.link) {
          setWarning(
            "Images, links and embeds are local only. Remove them before sharing.",
          );
          continue;
        }
        if (!e.index) continue;
        const copy = structuredClone(e);
        remote.set(e.id, copy);
        dirty.set(e.id, copy);
        setStatus("Saving…");
      }
    });
    function pointer({ pointer }: { pointer: { x: number; y: number } }) {
      if (active && socket.readyState === 1 && Date.now() - lastPointer > 65) {
        lastPointer = Date.now();
        socket.send(
          JSON.stringify({ type: "pointer", x: pointer.x, y: pointer.y }),
        );
      }
    }
    setSendPointer(() => pointer);
    function connect() {
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/api/boards/" +
          boardId +
          "/live",
      );
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "init") {
          self = msg.peer.id;
          editable = msg.peer.role !== "viewer";
          setInfo({ board: msg.board, peer: msg.peer, brief: msg.brief });
          remote.clear();
          for (const e of restoreElements(msg.elements, null))
            remote.set(e.id, e);
          if (editable) {
            for (const e of [...pending.values(), ...dirty.values()])
              if (newer(e, remote.get(e.id))) {
                dirty.set(e.id, e);
                remote.set(e.id, e);
              }
          } else dirty.clear();
          pending.clear();
          inflight = 0;
          attempts = 0;
          update();
          if (first && msg.elements.length)
            editor!.scrollToContent(undefined, { fitToContent: true });
          first = false;
          active = true;
          setStatus("Live");
          flush();
        } else if (msg.type === "patch" || msg.type === "ack") {
          if (msg.type === "ack" && --inflight === 0) {
            pending.clear();
            if (!dirty.size) setStatus("Live");
          }
          let changed = false;
          for (const e of msg.elements as Shape[]) {
            if (newer(e, remote.get(e.id))) {
              remote.set(e.id, e);
              dirty.delete(e.id);
              changed = true;
            }
          }
          if (changed) update();
        } else if (msg.type === "brief")
          setInfo((prev) => prev && { ...prev, brief: msg.brief });
        else if (msg.type === "peers") {
          setPeers(msg.peers);
          const ids = new Set(msg.peers.map((p: Peer) => p.id));
          for (const id of cursors.keys()) if (!ids.has(id)) cursors.delete(id);
          for (const peer of msg.peers as Peer[])
            if (peer.id !== self)
              cursors.set(peer.id as SocketId, {
                ...cursors.get(peer.id as SocketId),
                username: peer.name,
              });
          editor!.updateScene({ collaborators: new Map(cursors) });
        } else if (msg.type === "pointer") {
          cursors.set(msg.id, {
            ...cursors.get(msg.id),
            pointer: { x: msg.x, y: msg.y, tool: "pointer" },
          });
          editor!.updateScene({ collaborators: new Map(cursors) });
        }
      };
      socket.onclose = (event) => {
        active = false;
        if (disposed) return;
        if (event.code === 4008) {
          setFailure(
            "The board exceeded a drawing or message limit. Your last edit may be unsaved.",
          );
          return;
        }
        if (event.code === 4003 || ++attempts > 5) {
          setFailure(
            "Unable to open this room. Check your connection, sign-in and invitation.",
          );
          return;
        }
        setStatus("Reconnecting…");
        timer = window.setTimeout(
          connect,
          event.code === 4001 ? 50 : Math.min(attempts * 800, 4000),
        );
      };
    }
    connect();
    const protect = (e: BeforeUnloadEvent) => {
      if (inflight || dirty.size) {
        flush();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      disposed = true;
      clearInterval(interval);
      clearTimeout(timer);
      unsubscribe();
      socket.close();
      window.removeEventListener("beforeunload", protect);
    };
  }, [editor]);
  return { info, peers, status, failure, sendPointer, warning, setWarning };
}
