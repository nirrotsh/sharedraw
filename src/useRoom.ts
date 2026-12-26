import { useEffect, useState } from "react";
import { CaptureUpdateAction, restoreElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  Collaborator,
  SocketId,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement as Shape } from "@excalidraw/excalidraw/element/types";
import {
  participantLabel,
  heartbeatRequest,
  type RoomEvent,
  allowedTypes,
  type Board,
  type Brief,
  type Peer,
} from "./shared";
import { ApiError, boardId, boardApi, guestQuery } from "./api";
import { roomFrame } from "./roomFrame";
import { SceneSync } from "./sync";
type Info = { board: Board; brief: Brief; peer: Peer };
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
    const sync = new SceneSync();
    const ignored = new Set<string>();
    const cursors = new Map<SocketId, Collaborator>();
    let self: string,
      socket: WebSocket,
      active = false,
      disposed = false,
      editable = false,
      attempts = 0,
      timer = 0,
      deadline = 0,
      heartbeat = 0,
      pongDeadline = 0,
      lastPointer = 0,
      first = true;
    function update(scene = true, pointers = false) {
      editor!.updateScene({
        ...(scene ? { elements: sync.elements } : {}),
        ...(pointers ? { collaborators: new Map(cursors) } : {}),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
    const frame = roomFrame(update);
    function report() {
      if (active) setStatus(sync.saving ? "Saving…" : "Live");
    }
    function pause(reason: string) {
      active = false;
      setStatus("Unsaved");
      setWarning(reason + " Export your drawing before reloading.");
    }
    function stopTimers() {
      clearTimeout(deadline);
      clearTimeout(heartbeat);
      clearTimeout(pongDeadline);
    }
    // Only a confirmed write, successful reconciliation or a responsive idle
    // connection earns a new retry budget. A fresh handshake alone does not.
    function disconnect(code: number) {
      stopTimers();
      active = false;
      if (!disposed) frame.flush();
      socket.onmessage = socket.onclose = null;
      if (socket.readyState < 2)
        socket.close(code >= 3000 && code <= 4999 ? code : 4001);
      if (disposed) return;
      if (code === 4008) {
        pause("The last edit could not sync due to a board or drawing limit.");
        return;
      }
      if (code === 4003 || ++attempts > 4) {
        if (code !== 4003 && sync.saving)
          pause("Unable to confirm your changes.");
        else
          setFailure(
            "Unable to open this room. Check your connection, sign-in and invitation.",
          );
        return;
      }
      setStatus("Reconnecting…");
      timer = window.setTimeout(
        connect,
        code === 4001 ? 100 : code === 4013 ? 1500 : attempts * 500,
      );
    }
    function watchProgress() {
      clearTimeout(deadline);
      deadline = window.setTimeout(() => disconnect(4010), 12000);
    }
    function ping() {
      heartbeat = window.setTimeout(() => {
        if (!active) return;
        if (socket.readyState !== 1) return disconnect(4010);
        socket.send(heartbeatRequest);
        pongDeadline = window.setTimeout(() => disconnect(4010), 10000);
      }, 25000);
    }
    function flush() {
      if (!active || !editable || socket.readyState !== 1 || !sync.saving)
        return;
      try {
        const waiting = sync.awaitingAck;
        sync.flush((data) => socket.send(data));
        if (!waiting && sync.awaitingAck) watchProgress();
      } catch (e) {
        disconnect(4008);
        pause((e as Error).message);
      }
    }
    // Refresh through a verified HTTP session before the room lease expires.
    // Sleeping tabs still use the ordinary 4001 reconnect path.
    const renewal = window.setInterval(() => {
      if (!active) return;
      const current = socket;
      boardApi("renew", { peer: self }).catch((error) => {
        if (socket !== current || !active || disposed) return;
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        disconnect(denied ? 4003 : 4001);
      });
    }, 240000);
    const interval = window.setInterval(flush, 80);
    const unsubscribe = editor.onChange((elements) => {
      if (!editable || !active) return;
      for (const e of elements as Shape[]) {
        if (!allowedTypes.includes(e.type)) {
          if (e.isDeleted || ignored.has(e.id)) continue;
          ignored.add(e.id);
          setWarning(
            "Images and embeds cannot be shared. Only supported shapes are saved.",
          );
          continue;
        }
        if (!e.index) continue;
        if (e.link && !ignored.has(e.id)) {
          ignored.add(e.id);
          setWarning("Your shape will sync without its external link.");
        }
        sync.local(e.link ? { ...e, link: null } : e);
      }
      report();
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
          "/live" +
          guestQuery,
      );
      watchProgress();
      socket.onmessage = (event) => {
        if (disposed) return;
        const msg: RoomEvent<Shape> = JSON.parse(event.data);
        if (msg.type === "init") {
          frame.cancel();
          cursors.clear();
          clearTimeout(deadline);
          self = msg.peer.id;
          editable = msg.peer.role !== "viewer";
          setInfo({ board: msg.board, peer: msg.peer, brief: msg.brief });
          const reconciling = sync.saving;
          sync.initialize(restoreElements(msg.elements, null), editable);
          if (!sync.saving && reconciling) attempts = 0;
          ping();
          update(true, true);
          if (first && msg.elements.length)
            editor!.scrollToContent(undefined, { fitToContent: true });
          first = false;
          active = true;
          report();
          flush();
        } else if (msg.type === "patch" || msg.type === "ack") {
          if (sync.receive(msg.elements, msg.type === "ack"))
            frame.schedule("scene");
          if (msg.type === "ack") {
            attempts = 0;
            clearTimeout(deadline);
            if (sync.awaitingAck) watchProgress();
          }
          report();
        } else if (msg.type === "pong") {
          clearTimeout(pongDeadline);
          if (!sync.saving) attempts = 0;
          ping();
        } else if (msg.type === "brief")
          setInfo((prev) => prev && { ...prev, brief: msg.brief });
        else if (msg.type === "peers") {
          setPeers(msg.peers);
          const ids = new Set(msg.peers.map((p: Peer) => p.id));
          for (const id of cursors.keys()) if (!ids.has(id)) cursors.delete(id);
          for (const peer of msg.peers)
            if (peer.id !== self)
              cursors.set(peer.id as SocketId, {
                ...cursors.get(peer.id as SocketId),
                username: participantLabel(peer.name, peer.guest),
              });
          frame.schedule("cursors");
        } else if (msg.type === "pointer") {
          cursors.set(msg.id as SocketId, {
            ...cursors.get(msg.id as SocketId),
            pointer: { x: msg.x, y: msg.y, tool: "pointer" },
          });
          frame.schedule("cursors");
        }
      };
      socket.onclose = (event) => disconnect(event.code);
    }
    connect();
    const protect = (e: BeforeUnloadEvent) => {
      if (sync.saving) {
        flush();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      disposed = true;
      frame.cancel();
      clearInterval(interval);
      clearInterval(renewal);
      clearTimeout(timer);
      stopTimers();
      unsubscribe();
      socket.close();
      window.removeEventListener("beforeunload", protect);
    };
  }, [editor]);
  return { info, peers, status, failure, sendPointer, warning, setWarning };
}
