import { useEffect, useState } from "react";
import { CaptureUpdateAction, restoreElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  Collaborator,
  SocketId,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement as Shape } from "@excalidraw/excalidraw/element/types";
import { allowedTypes, type Board, type Brief, type Peer } from "./shared";
import { boardId, boardApi } from "./api";
type Info = { board: Board; brief: Brief; peer: Peer };
import { SceneSync } from "./sync";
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
    const cursors = new Map<SocketId, Collaborator>();
    let self: string,
      socket: WebSocket,
      active = false,
      disposed = false,
      editable = false,
      attempts = 0,
      timer = 0,
      lastPointer = 0,
      first = true;
    function update() {
      editor!.updateScene({
        elements: sync.elements,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
    function report() {
      if (active) setStatus(sync.saving ? "Saving…" : "Live");
    }
    function pause(reason: string) {
      active = false;
      setStatus("Unsaved");
      setWarning(reason + " Export your drawing before reloading.");
    }
    function flush() {
      if (!active || !editable || socket.readyState !== 1 || !sync.saving)
        return;
      try {
        sync.flush((data) => socket.send(data));
      } catch (e) {
        pause((e as Error).message);
        socket.close(4008, "Unable to sync");
      }
    }
    // Refresh through a verified HTTP session before the room lease expires.
    // Sleeping tabs still use the ordinary 4001 reconnect path.
    const renewal = window.setInterval(() => {
      if (!active) return;
      const current = socket;
      boardApi("renew", { peer: self }).catch(() => {
        if (current.readyState === 1) current.close(4001, "Renew session");
      });
    }, 240000);
    const interval = window.setInterval(flush, 80);
    const unsubscribe = editor.onChange((elements) => {
      if (!editable || !active) return;
      for (const e of elements as Shape[]) {
        if (!allowedTypes.includes(e.type) || e.link) {
          setWarning(
            "Images, links and embeds are local only. Remove them before sharing.",
          );
          continue;
        }
        if (!e.index) continue;
        sync.local(e);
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
          "/live",
      );
      socket.onmessage = (event) => {
        if (disposed) return;
        const msg = JSON.parse(event.data);
        if (msg.type === "init") {
          self = msg.peer.id;
          editable = msg.peer.role !== "viewer";
          setInfo({ board: msg.board, peer: msg.peer, brief: msg.brief });
          sync.initialize(restoreElements(msg.elements, null), editable);
          attempts = 0;
          update();
          if (first && msg.elements.length)
            editor!.scrollToContent(undefined, { fitToContent: true });
          first = false;
          active = true;
          report();
          flush();
        } else if (msg.type === "patch" || msg.type === "ack") {
          if (sync.receive(msg.elements, msg.type === "ack")) update();
          report();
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
          pause(
            "The last edit could not sync due to a board or drawing limit.",
          );
          return;
        }
        if (event.code !== 4003 && attempts >= 5 && sync.saving) {
          pause("Connection lost.");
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
      if (sync.saving) {
        flush();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      disposed = true;
      clearInterval(interval);
      clearInterval(renewal);
      clearTimeout(timer);
      unsubscribe();
      socket.close();
      window.removeEventListener("beforeunload", protect);
    };
  }, [editor]);
  return { info, peers, status, failure, sendPointer, warning, setWarning };
}
