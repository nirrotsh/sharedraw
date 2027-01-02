import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  exportToSvg,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  PanelRight,
  UserPlus,
  X,
  Check,
  Copy,
  Camera,
  CircleStop,
  Download,
  Database,
  Server,
  Network,
  Layers,
  Trash2,
  ChevronLeft,
  FileText,
} from "lucide-react";
import { Create } from "./Create";
import { Dialog } from "./Dialog";
import { Timer } from "./Timer";
import { CoInterviewers, Invitations } from "./Invitations";
import { boardApi, guestId } from "./api";
import type { RoomRequests, RoomResults } from "./contracts";
import { useRoom } from "./useRoom";
import { participantLabel, type Person, type Snapshot } from "./shared";
import { ProjectLink } from "./ProjectLink";
import "./room.css";
Object.assign(window, { EXCALIDRAW_ASSET_PATH: "/" });
function Share({
  initialGuest,
  close,
}: {
  initialGuest: boolean;
  close: () => void;
}) {
  const [people, setPeople] = useState<Person[]>([]),
    [guest, setGuest] = useState(initialGuest),
    [invite, setInvite] = useState<RoomResults<never>["invite"]>(),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false),
    [error, setError] = useState("");
  const currentLoad = useRef<Promise<RoomResults<never>["people"]> | null>(
    null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  function load() {
    const request = boardApi("people");
    currentLoad.current = request;
    request
      .then((d) => {
        if (request !== currentLoad.current) return;
        setPeople(d.people);
        setRefreshing(false);
        setLoadError("");
      })
      .catch((e) => {
        if (request === currentLoad.current) setLoadError(e.message);
      })
      .finally(() => {
        if (request === currentLoad.current) currentLoad.current = null;
      });
  }
  useEffect(load, []);
  const pending = people.some((p) => p.pending && p.email);
  useEffect(() => {
    if (!pending && !refreshing) return;
    const timer = setInterval(() => {
      if (!currentLoad.current) load();
    }, 5000);
    return () => clearInterval(timer);
  }, [pending, refreshing]);
  const [resent, setResent] = useState("");
  async function resend(p: Person) {
    if (!p.email || p.role === "host") return;
    setBusy(true);
    setError("");
    setResent("");
    try {
      await boardApi("mail", { email: p.email, resend: p.id, role: p.role });
      setResent(p.email);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      // Even failed delivery can replace the invitation ID in the room.
      setRefreshing(true);
      setBusy(false);
      load();
    }
  }
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setCopied(false);
    setInvite(undefined);
    setBusy(true);
    try {
      const fields = new FormData(e.currentTarget);
      const role = fields.get("role") === "editor" ? "editor" : "viewer";
      const hours = Number(fields.get("hours"));
      if (guest && (!Number.isInteger(hours) || hours < 1 || hours > 24))
        throw new Error("Choose between 1 and 24 hours.");
      const result = await boardApi("invite", {
        role,
        guest: true,
        name: String(fields.get("name") ?? ""),
        hours,
      });
      setInvite(result);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const link =
    location.origin +
    location.pathname +
    (guest && invite ? "?guest=" + invite.id : "");
  async function access(id: string, role: string) {
    if (role !== "viewer" && role !== "editor" && role !== "remove") return;
    try {
      await boardApi("access", { id, role });
      setInvite(undefined);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title="Share board" close={close}>
      <label>
        Invite as
        <select
          disabled={busy}
          value={guest ? "guest" : "account"}
          onChange={(e) => {
            setGuest(e.target.value === "guest");
            setInvite(undefined);
            setError("");
          }}
        >
          <option value="guest">Guest · no sign-in</option>
          <option value="account">Co-interviewer</option>
        </select>
      </label>
      {!guest ? (
        <CoInterviewers people={people} refresh={load} />
      ) : (
        <>
          <p>
            The one-time key expires in 24 hours. Access starts on first use.
            Guests can rejoin in the same browser.
          </p>
          <form onSubmit={send} onChange={() => setInvite(undefined)}>
            <div className="row">
              <label className="grow">
                Guest name
                <input name="name" required maxLength={40} disabled={busy} />
              </label>
              <label style={{ width: 110 }}>
                Hours
                <input
                  name="hours"
                  type="number"
                  min={1}
                  max={24}
                  required
                  defaultValue={2}
                  disabled={busy}
                />
              </label>
            </div>
            <div className="row" style={{ marginTop: 16 }}>
              <select
                className="grow"
                name="role"
                aria-label="Permission"
                disabled={busy}
                defaultValue="editor"
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button disabled={busy} className="primary">
                Generate access key
              </button>
            </div>
          </form>
          {invite && (
            <div className="notice">
              <strong>{invite.name} · Shown once</strong>
              <label>
                Board link
                <input
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <label>
                Access key
                <input
                  readOnly
                  className="invite-code"
                  value={invite.code}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                className="primary full"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      "Join my ShareDraw board\n" +
                        link +
                        "\nAccess key: " +
                        invite.code,
                    );
                    setCopied(true);
                  } catch {
                    setError("Select the link and key to copy them manually.");
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy link and key"}
              </button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <h3>Board access</h3>
      {loadError && (
        <p role="alert">
          {loadError} <button onClick={load}>Retry</button>
        </p>
      )}
      {people.map((p) => (
        <div className="row person" key={p.id}>
          <span className="grow">
            {p.name}
            {p.pending && <small>Pending</small>}
            {p.pending && p.email && (
              <button disabled={busy || refreshing} onClick={() => resend(p)}>
                Resend
              </button>
            )}
            {p.pending && p.email === resent && (
              <small role="status">Invitation resent</small>
            )}
            {p.guestUntil && (
              <small>
                Until{" "}
                {new Date(p.guestUntil).toLocaleString(undefined, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </small>
            )}
          </span>
          {p.role === "host" ? (
            <small>Owner</small>
          ) : (
            <>
              <select
                disabled={busy || (refreshing && p.pending)}
                aria-label={"Role for " + p.name}
                value={p.role}
                onChange={(e) => access(p.id, e.target.value)}
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button
                disabled={busy || (refreshing && p.pending)}
                title="Remove access"
                onClick={() => access(p.id, "remove")}
              >
                <Trash2 />
              </button>
            </>
          )}
        </div>
      ))}
      <button
        className="danger"
        title="End interview"
        aria-label="End interview"
        onClick={async () => {
          if (confirm("End this interview and revoke all shared access?")) {
            try {
              await boardApi("end", {});
              close();
            } catch (e) {
              setError((e as Error).message);
            }
          }
        }}
      >
        <CircleStop />
      </button>
    </Dialog>
  );
}
const components = [
  ["API server", Server, "#d3f9d8"],
  ["Database", Database, "#e5dbff"],
  ["Queue", Layers, "#ffec99"],
  ["Load balancer", Network, "#a5d8ff"],
] as const;
export default function Room() {
  const [editor, setEditor] = useState<ExcalidrawImperativeAPI | null>(null),
    [open, setOpen] = useState(innerWidth > 760),
    [share, setShare] = useState<"guest" | "account" | null>(() =>
      new URLSearchParams(location.search).get("sharing") === "1"
        ? "account"
        : null,
    ),
    [shots, setShots] = useState<Snapshot[]>([]),
    [copying, setCopying] = useState(false),
    [formats, setFormats] = useState(false);
  const { info, peers, status, failure, sendPointer, warning, setWarning } =
    useRoom(editor);
  const brief = info?.brief,
    host = info?.peer.role === "host",
    canShare = host && !!brief && !brief.closed,
    locked =
      !info ||
      info.peer.role === "viewer" ||
      (status !== "Live" && status !== "Saving…");
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("sharing") === "1") {
      url.searchParams.delete("sharing");
      history.replaceState(history.state, "", url);
    }
  }, []);
  useEffect(() => {
    if (host)
      boardApi("people")
        .then((d) => setShots(d.shots))
        .catch((e) => setWarning(e.message));
  }, [host, setWarning]);
  async function action(
    ...args: ["timer"] | ["snapshot"] | ["check", RoomRequests["check"]]
  ) {
    const [name, data] = args;
    try {
      if (name === "check") await boardApi(name, data);
      else await boardApi(name, {});
      if (name === "snapshot") setShots((await boardApi("people")).shots);
    } catch (e) {
      setWarning((e as Error).message);
    }
  }
  function insert(name: string, color: string) {
    if (!editor || locked) return;
    const { width, height, scrollX, scrollY, zoom } = editor.getAppState();
    const existing = editor.getSceneElementsIncludingDeleted();
    const columns = Math.max(
      1,
      Math.min(3, Math.floor(width / zoom.value / 210)),
    );
    const start = host ? 0 : columns - 1;
    const slots = Array.from({ length: columns * 5 }, (_, i) => {
      const column = (i + start) % columns;
      return {
        x:
          width / 2 / zoom.value -
          scrollX -
          90 +
          (column - (columns - 1) / 2) * 215,
        y:
          height / 2 / zoom.value -
          scrollY -
          43 +
          [0, -1, 1, -2, 2][Math.floor(i / columns)] * 119,
      };
    });
    const { x, y } =
      slots.find(
        (pos) =>
          !existing.some(
            (e) =>
              !e.isDeleted &&
              e.x < pos.x + 190 &&
              e.x + e.width > pos.x - 10 &&
              e.y < pos.y + 96 &&
              e.y + e.height > pos.y - 10,
          ),
      ) ?? slots[0];
    const elements = convertToExcalidrawElements([
      {
        type: name === "Database" ? "ellipse" : "rectangle",
        x,
        y,
        width: 180,
        height: 86,
        backgroundColor: color,
        fillStyle: "solid",
        roughness: 0,
        label: { text: name, fontSize: 19 },
      },
    ]);
    editor.updateScene({
      elements: [...existing, ...elements],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }
  async function download(format: string, shot?: Snapshot) {
    try {
      const elements = shot
        ? await boardApi("download", { id: shot.id })
        : editor!.getSceneElements();
      const options = {
        elements: elements.filter((e: { isDeleted: boolean }) => !e.isDeleted),
        files: {},
        appState: { exportBackground: true, viewBackgroundColor: "#ffffff" },
      };
      if (!options.elements.length) throw Error("Add a drawing first.");
      const blob =
        format === "png"
          ? await exportToBlob(options)
          : new Blob([(await exportToSvg(options)).outerHTML], {
              type: "image/svg+xml",
            });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download =
        info?.board.title + (shot ? "-" + shot.time : "") + "." + format;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      setFormats(false);
    } catch (e) {
      setWarning((e as Error).message);
      setFormats(false);
    }
  }
  if (failure)
    return (
      <div className="center">
        <section className="card">
          <p role="alert">{failure}</p>
          {guestId ? (
            <a href={location.href}>Reopen invitation</a>
          ) : (
            <a href="/">Return home</a>
          )}
        </section>
      </div>
    );
  return (
    <div className="workspace">
      <header>
        {!guestId && (
          <a href="/" className="row" title="Back to boards">
            <ChevronLeft />
            <img width="32" src="/mark.svg" alt="ShareDraw" />
          </a>
        )}
        <strong className="title">
          {info?.board.title || "Opening board…"}
        </strong>
        <span className="status" data-state={status} role="status">
          {status}
        </span>
        <div className="grow" />
        <ProjectLink />
        {brief && (
          <Timer brief={brief} host={host} toggle={() => action("timer")} />
        )}
        <div className="peers">
          {peers
            .filter(
              (p, i, all) =>
                p.guest &&
                all.findIndex(
                  (other) => other.guest && other.name === p.name,
                ) === i,
            )
            .map((p) => (
              <span
                className="guest-name"
                key={p.id}
                title={participantLabel(p.name, true)}
              >
                <b>{p.name}</b> [Guest]
              </span>
            ))}
          {peers
            .filter((p) => !p.guest)
            .slice(0, 5)
            .map((p) => (
              <span key={p.id} title={p.name + " · " + p.role}>
                {p.name.slice(0, 2).toUpperCase()}
              </span>
            ))}
        </div>
        <span className="role">{host ? "owner" : info?.peer.role}</span>
        <button title="Export drawing" onClick={() => setFormats(true)}>
          <Download />
        </button>
        {host && brief?.closed && (
          <button
            title="Duplicate"
            aria-label="Duplicate"
            onClick={() => setCopying(true)}
          >
            <Copy />
          </button>
        )}
        {canShare && (
          <button
            className="primary"
            onClick={() => setShare("guest")}
            aria-label="Share"
          >
            <UserPlus />
            <span>Share</span>
          </button>
        )}
        <button
          title="Toggle interview panel"
          aria-pressed={open}
          onClick={() => setOpen(!open)}
        >
          <PanelRight />
        </button>
      </header>
      {!guestId && <Invitations />}
      <main>
        <div
          className="drawing"
          onDropCapture={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <Excalidraw
            excalidrawAPI={setEditor}
            viewModeEnabled={locked}
            isCollaborating
            onPointerUpdate={sendPointer}
            initialData={{ appState: { viewBackgroundColor: "#ffffff" } }}
            UIOptions={{
              tools: { image: false },
              canvasActions: {
                saveToActiveFile: false,
                loadScene: false,
                changeViewBackgroundColor: false,
                toggleTheme: false,
              },
            }}
            onPaste={(data) => !Object.keys(data.files ?? {}).length}
            validateEmbeddable={false}
          />
          {warning && (
            <button className="toast" onClick={() => setWarning("")}>
              {warning}
              <X />
            </button>
          )}
        </div>
        {open && brief && (
          <aside>
            <div className="row eyebrow">
              <FileText />
              Interview brief
              <span className="grow" />
              <button title="Hide panel" onClick={() => setOpen(false)}>
                <X />
              </button>
            </div>
            <h2>{info.board.title}</h2>
            <p>
              {brief.prompt ||
                "Use the canvas to work through the design together."}
            </p>
            {brief.closed && (
              <div className="notice">Interview ended · Owner only</div>
            )}
            {brief.tasks.length > 0 && (
              <section>
                <div className="row">
                  <b className="grow">Discussion</b>
                  <small>
                    {brief.checked.filter(Boolean).length} /{" "}
                    {brief.tasks.length}
                  </small>
                </div>
                {brief.tasks.map((t, i) => (
                  <label className="task" key={i}>
                    <input
                      type="checkbox"
                      checked={brief.checked[i]}
                      disabled={locked}
                      onChange={(e) =>
                        action("check", { index: i, done: e.target.checked })
                      }
                    />
                    {t}
                  </label>
                ))}
              </section>
            )}
            {!locked && (
              <section>
                <b>Architecture shapes</b>
                <div className="shapes">
                  {components.map(([name, Icon, color]) => (
                    <button key={name} onClick={() => insert(name, color)}>
                      <Icon />
                      {name}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {host && (
              <section>
                <div className="row">
                  <b className="grow">Snapshots</b>
                  <button
                    title="Save snapshot"
                    disabled={status !== "Live"}
                    onClick={() => action("snapshot")}
                  >
                    <Camera />
                    Save
                  </button>
                </div>
                {!shots.length && (
                  <small>Save a point in the discussion as a drawing.</small>
                )}
                {shots.map((shot) => (
                  <button key={shot.id} onClick={() => download("png", shot)}>
                    <Download />
                    {new Date(shot.time).toLocaleTimeString()} · PNG
                  </button>
                ))}
              </section>
            )}
          </aside>
        )}
      </main>
      {canShare && share && (
        <Share initialGuest={share === "guest"} close={() => setShare(null)} />
      )}
      {copying && host && info?.brief.closed && (
        <Dialog title="New board from exercise" close={() => setCopying(false)}>
          <Create source={info.board} />
        </Dialog>
      )}
      {formats && (
        <Dialog title="Export drawing" close={() => setFormats(false)}>
          <p>Download the current canvas.</p>
          <button className="primary" onClick={() => download("png")}>
            Save PNG
          </button>{" "}
          <button onClick={() => download("svg")}>Save SVG</button>
        </Dialog>
      )}
    </div>
  );
}
