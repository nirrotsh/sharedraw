import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ArrowRight, Layers, Plus, Trash2, X, Link2 } from "lucide-react";
import {
  api,
  ApiError,
  boardId,
  boardApi,
  guestQuery,
  boardIdFromPath,
  type BoardEntry,
  type ClaimResult,
} from "./api";
import { boardIdPattern } from "./shared";

function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function pastedBoardId(input: string) {
  if (boardIdPattern.test(input)) return input;
  const url = URL.parse(input);
  if (url?.origin !== location.origin) return "";
  return boardIdFromPath(url.pathname) ?? "";
}

async function hasAccess(id: string) {
  return (await boardApi("member", { lookupOnly: true }, id)).member;
}

async function redeemKey(id: string, code: string) {
  try {
    await boardApi("join", { code }, id);
  } catch (error) {
    if (error instanceof ApiError && error.status >= 400 && error.status < 500)
      throw error;
    // The room may have consumed the key before the response was lost.
    if (!(await hasAccess(id).catch(() => false)))
      throw new Error(
        "Couldn’t confirm access. Check your connection and try joining again.",
      );
  }
}

export function Join() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Direct links already checked membership on page load, but retries must recheck.
  const checkMembership = useRef(!boardId);
  async function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const input = String(form.get("board") ?? "").trim();
    if (busy) return;
    setError("");
    const id = boardId || pastedBoardId(input);
    if (!boardIdPattern.test(id))
      return setError("Paste the board ID or a ShareDraw board link.");
    setBusy(true);
    try {
      const existing = checkMembership.current && (await hasAccess(id));
      if (!existing) {
        const code = String(form.get("code") ?? "").trim();
        if (!code) {
          setBusy(false);
          return setError("Enter the access key from the board owner.");
        }
        checkMembership.current = true;
        await redeemKey(id, code);
      }
      location.assign("/board/" + id + guestQuery);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  return (
    <form onSubmit={join}>
      {!boardId && (
        <label>
          Board ID or link
          <input required name="board" autoComplete="off" />
        </label>
      )}
      <label>
        Access key
        <input
          name="code"
          autoComplete="one-time-code"
          placeholder="XXXX-XXXX-XXXX"
          spellCheck={false}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary full" disabled={busy}>
        Join board
        <ArrowRight />
      </button>
    </form>
  );
}

function Create() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ title: "", prompt: "", tasks: "" });
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { id } = await api("boards", {
        ...draft,
        temporary: new FormData(e.currentTarget).has("temporary"),
      });
      location.assign("/board/" + id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={create}>
      <button
        type="button"
        className="example"
        onClick={() =>
          setDraft({
            title: "URL shortener",
            prompt:
              "Design a service that turns a long URL into a short link. Walk through a redirect when the cache is cold.",
            tasks: "Redirect flow\nUnique short codes\nExpired links",
          })
        }
      >
        Use example
      </button>
      <label>
        Board title
        <input
          required
          maxLength={90}
          value={draft.title}
          placeholder="Design a rate limiter"
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      <label>
        Interview prompt <small>Optional</small>
        <textarea
          rows={3}
          maxLength={2000}
          value={draft.prompt}
          onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
        />
      </label>
      <label>
        Checklist <small>One topic per line, up to 12</small>
        <textarea
          rows={3}
          maxLength={1500}
          value={draft.tasks}
          onChange={(e) => setDraft({ ...draft, tasks: e.target.value })}
        />
      </label>
      <label>
        <input type="checkbox" name="temporary" /> Automatically delete after
        seven days
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary full" disabled={busy}>
        Create board
        <Plus />
      </button>
    </form>
  );
}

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
                <span className="role-label">{b.role}</span>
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
                className="danger"
                aria-label={"Delete " + b.title}
                onClick={() => remove(b)}
              >
                <Trash2 />
              </button>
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
      {Form && modal && (
        <Dialog title={modal} close={() => setModal(undefined)}>
          <Form />
        </Dialog>
      )}
    </main>
  );
}
