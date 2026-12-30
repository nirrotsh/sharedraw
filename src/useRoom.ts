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
  allowedTypes,
  type Board,
  type Brief,
  type Peer,
} from "./shared";
import { roomSession } from "./roomSession";
import { boardId, boardApi, guestQuery } from "./api";
import { roomFrame } from "./roomFrame";
import { SceneSync, patchBudget } from "./sync";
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
    const sync = new SceneSync(patchBudget());
    const ignored = new Set<string>();
    const cursors = new Map<SocketId, Collaborator>();
    let self: string,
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
      setStatus(sync.saving ? "Saving…" : "Live");
    }
    function pause(reason: string) {
      setStatus("Unsaved");
      setWarning(reason + " Export your drawing before reloading.");
    }
    const session = roomSession<Shape>({
      sync,
      report,
      pause,
      offline: frame.flush,
      reconnecting: () => setStatus("Reconnecting…"),
      failed: () =>
        setFailure(
          "Unable to open this room. Check your connection, sign-in and invitation.",
        ),
      renew: async (peer) => {
        await boardApi("renew", { peer });
      },
      open: () =>
        new WebSocket(
          (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host +
            "/api/boards/" +
            boardId +
            "/live" +
            guestQuery,
        ),
      receive(msg) {
        if (msg.type === "init") {
          frame.cancel();
          cursors.clear();

          self = msg.peer.id;
          const editable = msg.peer.role !== "viewer";
          setInfo({ board: msg.board, peer: msg.peer, brief: msg.brief });

          sync.initialize(restoreElements(msg.elements, null), editable);

          update(true, true);
          if (first && msg.elements.length)
            editor!.scrollToContent(undefined, { fitToContent: true });
          first = false;
        } else if (msg.type === "patch" || msg.type === "ack") {
          if (sync.receive(msg.elements, msg.type === "ack"))
            frame.schedule("scene");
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
      },
    });
    const unsubscribe = editor.onChange((elements) => {
      if (!session.canEdit) return;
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
      if (session.active && Date.now() - lastPointer > 65) {
        lastPointer = Date.now();
        session.send(
          JSON.stringify({ type: "pointer", x: pointer.x, y: pointer.y }),
        );
      }
    }
    setSendPointer(() => pointer);
    const protect = (e: BeforeUnloadEvent) => {
      if (sync.saving) {
        session.flush();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      frame.cancel();
      session.dispose();
      unsubscribe();
      window.removeEventListener("beforeunload", protect);
    };
  }, [editor]);
  return { info, peers, status, failure, sendPointer, warning, setWarning };
}
