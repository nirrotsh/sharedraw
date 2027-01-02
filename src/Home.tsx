import { useEffect, useState, type FormEvent } from "react";
import { CircleStop, Copy, Layers, Plus, Trash2, Link2 } from "lucide-react";
import { api, boardApi, type BoardEntry, type ClaimResult } from "./api";
import { Join } from "./Join";
import { Dialog } from "./Dialog";
import { Create } from "./Create";
function Claim() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ClaimResult>();
  const [error, setError] = useState("");
  async function claim(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      if (busy) return;
      setError("");
      setBusy(true);
      const result = await api("claim", {
        key: String(new FormData(e.currentTarget).get("key") ?? ""),
      });
      if (result.pending || result.unavailable) return setProgress(result);
      location.reload();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  if (progress)
    return (
      <>
        <div role="status">
          <p>Boards transferred · {progress.claimed}</p>
          {progress.unavailable > 0 && (
            <p>Expired or missing boards · {progress.unavailable}</p>
          )}
          {progress.pending > 0 && (
            <p>
              Still transferring · {progress.pending}
              <br />
              Refresh your dashboard later to see completed transfers.
            </p>
          )}
        </div>
        <button className="primary full" onClick={() => location.reload()}>
          View boards
        </button>
      </>
    );
  return (
    <form onSubmit={claim}>
      <p>
        Move all active boards for this key into your account. Original expiry
        dates stay in place. Share new keys with anyone who still needs access.
      </p>
      <label>
        Previous host key
        <input name="key" type="password" required autoComplete="off" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary full">
        Claim boards
      </button>
    </form>
  );
}

const dialogs = {
  "New board": Create,
  "Join shared board": Join,
  "Claim existing boards": Claim,
};

export function Home() {
  const [modal, setModal] = useState<keyof typeof dialogs>();
  const [source, setSource] = useState<{
    board: BoardEntry;
    includeDrawing: boolean;
  }>();
  const [notice, setNotice] = useState("");
  const [boards, setBoards] = useState<BoardEntry[]>();
  const [error, setError] = useState("");
  function loadBoards() {
    setError("");
    api("boards")
      .then(setBoards)
      .catch((e) => setError(e.message));
  }
  useEffect(loadBoards, []);
  async function endInterview(b: BoardEntry) {
    if (
      !confirm(
        `End the interview on “${b.title}” and permanently revoke all shared access?`,
      )
    )
      return;
    setError("");
    try {
      await boardApi("end", {}, b.id);
      setBoards((items) =>
        items?.map((item) =>
          item.id === b.id ? { ...item, closed: true } : item,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove(b: BoardEntry) {
    if (
      !confirm(
        "Permanently delete “" +
          b.title +
          "” and all its snapshots for everyone?",
      )
    )
      return;
    try {
      const result = await boardApi("delete", {}, b.id);
      if (result.pending)
        setNotice(
          "Board removed from the dashboard. The server will retry the remaining deletion steps.",
        );
      setBoards((items) => items?.filter((item) => item.id !== b.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function list(owned: boolean) {
    const items = boards?.filter((b) => (b.role === "owner") === owned);
    if (!items) return null;
    if (!items.length)
      return (
        <div className="empty">
          {owned
            ? "Create a board to start drawing."
            : "Boards you join will appear here."}
        </div>
      );
    return (
      <div className="board-grid">
        {items.map((b) => (
          <article className="card" key={b.id}>
            <a href={"/board/" + b.id}>
              <span className="row">
                <span className="badge">
                  <Layers />
                </span>
                <span className="role-label">
                  {b.closed ? "Interview ended" : b.role}
                </span>
              </span>
              <h3>{b.title}</h3>
              <small>
                {!owned && "By " + b.owner + " · "}Updated{" "}
                {new Date(b.updated ?? b.created).toLocaleDateString()}
              </small>
              {b.expires && (
                <small>Expires {new Date(b.expires).toLocaleString()}</small>
              )}
            </a>
            {owned && (
              <button
                className="use-template"
                onClick={() => setSource({ board: b, includeDrawing: true })}
              >
                <Layers /> Use as template
              </button>
            )}
            {owned && (
              <div className="board-actions">
                {b.closed === false && (
                  <button
                    title="End interview"
                    aria-label={"End interview on " + b.title}
                    onClick={() => endInterview(b)}
                  >
                    <CircleStop />
                  </button>
                )}
                <button
                  title={
                    b.closed
                      ? "Duplicate"
                      : b.closed === false
                        ? "End interview to duplicate"
                        : "Interview status unavailable"
                  }
                  aria-label={"Duplicate " + b.title}
                  disabled={!b.closed}
                  onClick={() => setSource({ board: b, includeDrawing: false })}
                >
                  <Copy />
                </button>
                <button
                  className="danger"
                  title="Delete"
                  aria-label={"Delete " + b.title}
                  onClick={() => remove(b)}
                >
                  <Trash2 />
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    );
  }
  const Form = modal && dialogs[modal];
  return (
    <main className="home">
      <div className="row toolbar">
        <h1 className="grow">My boards</h1>
        <button
          className="outline"
          onClick={() => setModal("Join shared board")}
        >
          <Link2 />
          Join shared board
        </button>
        <button className="primary" onClick={() => setModal("New board")}>
          <Plus />
          New board
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {boards ? (
        <>
          {list(true)}
          <h2>Shared with me</h2>
          {list(false)}
        </>
      ) : error ? (
        <button onClick={loadBoards}>Retry loading boards</button>
      ) : (
        <small>Loading boards…</small>
      )}
      <footer>
        <button onClick={() => setModal("Claim existing boards")}>
          Claim existing boards
        </button>
      </footer>
      {source && (
        <Dialog
          title={
            source.includeDrawing
              ? "New board from template"
              : "Duplicate board"
          }
          close={() => setSource(undefined)}
        >
          <Create
            source={source.board}
            includeDrawing={source.includeDrawing}
          />
        </Dialog>
      )}
      {Form && modal && (
        <Dialog title={modal} close={() => setModal(undefined)}>
          <Form />
        </Dialog>
      )}
    </main>
  );
}
