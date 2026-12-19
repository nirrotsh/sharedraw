import { lazy, Suspense, useState, useEffect, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Plus,
  ArrowUpRight,
  LogOut,
  Layers,
  PenLine,
} from "lucide-react";
import { Hosts } from "./Hosts";
import { api, boardId, boardApi } from "./api";
import type { User, Board } from "./shared";
import "./style.css";
const Room = lazy(() => import("./Room"));
export function Brand() {
  return (
    <a href="/" className="brand">
      <img src="/mark.svg" width="34" alt="" />
      ShareDraw
    </a>
  );
}
const example = {
  title: "URL shortener",
  prompt:
    "Design a service that turns a long URL into a short link. Walk through a redirect when the cache is cold.",
  tasks: "Redirect flow\nUnique short codes\nExpired links",
};
function Login({ local, refresh }: { local: boolean; refresh: () => void }) {
  const [name, setName] = useState(""),
    [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (boardId) await boardApi("join", { name, code });
      else await api("auth/host", { key: code });
      refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="entry">
      <section className="poster">
        <Brand />
        <div>
          <div className="eyebrow">System design interviews</div>
          <h1>
            Think together.
            <br />
            Draw it out.
          </h1>
          <svg viewBox="0 0 470 190" className="sketch" aria-hidden="true">
            <g
              fill="none"
              stroke="#25473e"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M110 91l60 -2 -9 -6m9 6 -9 7M288 89C336 89 301 34 352 33l-8 -6m8 6 -8 6M288 88C336 88 301 145 352 145l-8 -6m8 6 -8 6" />
              <rect
                x="3"
                y="64"
                width="106"
                height="56"
                rx="13"
                fill="#fffdf6"
                transform="rotate(-3 56 92)"
              />
              <rect
                x="178"
                y="56"
                width="110"
                height="66"
                rx="13"
                fill="#acf1cd"
                transform="rotate(2 230 90)"
              />
              <rect
                x="360"
                y="8"
                width="104"
                height="52"
                rx="13"
                fill="#ffe6a6"
              />
              <path
                fill="#d6d7fc"
                d="M361 129v32c0 18 102 18 102 0v-32c0-17-102-17-102 0Z"
              />
              <path d="M361 129c0 17 102 17 102 0" />
            </g>
            <g
              textAnchor="middle"
              fontSize="17"
              fontWeight="600"
              fill="#213f34"
            >
              <text x="56" y="98">
                Client
              </text>
              <text x="233" y="96">
                API
              </text>
              <text x="412" y="40">
                Cache
              </text>
              <text x="412" y="161">
                Store
              </text>
            </g>
            <path
              d="M245 116l6 25 6-10 13-5Z"
              stroke="white"
              strokeWidth="2"
              fill="#e66e3d"
            />
            <rect
              x="262"
              y="136"
              width="54"
              height="26"
              rx="7"
              fill="#c85023"
            />
            <text fill="white" x="273" y="154" fontSize="14">
              Alex
            </text>
          </svg>
        </div>
        <small>One canvas for the whole conversation.</small>
      </section>
      <div className="center">
        <form className="login" onSubmit={submit}>
          <h2>{boardId ? "Join the interview" : "Host sign-in"}</h2>
          <p>
            {boardId
              ? "Enter your display name and the one-time code your host shared in chat."
              : "Use your private host key to create and manage boards. Guests can join from their board link."}
          </p>
          {boardId && (
            <label>
              Your name
              <input
                required
                autoComplete="name"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <label>
            {boardId ? "Invitation code" : "Host key"}
            <input
              required
              autoComplete={boardId ? "one-time-code" : "current-password"}
              type={boardId ? "text" : "password"}
              spellCheck={false}
              placeholder={
                boardId ? "XXXX-XXXX-XXXX" : "Paste your private key"
              }
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary full" disabled={busy}>
            {busy ? "Working…" : boardId ? "Join board" : "Sign in"}
            <ArrowRight />
          </button>
          {boardId ? (
            <a className="row" style={{ marginTop: 20 }} href="/">
              Host sign-in
            </a>
          ) : (
            local && (
              <p className="notice">
                Local host key <strong>local-demo</strong>
              </p>
            )
          )}
        </form>
      </div>
    </div>
  );
}
function Home({ user, logout }: { user: User; logout: () => void }) {
  const [managing, setManaging] = useState(false);
  const [boards, setBoards] = useState<Board[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ title: "", prompt: "", tasks: "" });
  useEffect(() => {
    api("boards")
      .then(setBoards)
      .catch((e) => setError(e.message));
  }, []);
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { id } = await api("boards", draft);
      location.assign("/board/" + id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <Brand />
        <span className="grow" />
        {user.admin && (
          <button onClick={() => setManaging(true)}>Manage hosts</button>
        )}
        <small>{user.name}</small>
        <button onClick={logout} title="Sign out">
          <LogOut />
        </button>
      </header>
      {managing && <Hosts close={() => setManaging(false)} />}
      <div className="home">
        <div>
          <div className="eyebrow">Interviewer workspace</div>
          <h1>Your boards</h1>
          <p>Boards expire seven days after creation.</p>
          {error && <p role="alert">{error}</p>}
          {boards.length ? (
            boards.map((b) => (
              <a className="card row" key={b.id} href={"/board/" + b.id}>
                <span className="badge">
                  <Layers />
                </span>
                <span className="grow">
                  <b>{b.title}</b>
                  <small>Expires {new Date(b.expires).toLocaleString()}</small>
                </span>
                <ArrowUpRight />
              </a>
            ))
          ) : (
            <div className="empty">
              <PenLine />
              <h3>Ready for your first interview?</h3>
              <p>Create a board, then invite your candidate.</p>
            </div>
          )}
        </div>
        <form className="card" onSubmit={create}>
          <div className="row">
            <h2>New board</h2>
            <span className="grow" />
            <button type="button" onClick={() => setDraft(example)}>
              Use example
            </button>
          </div>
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
            Interview prompt
            <textarea
              rows={4}
              maxLength={2000}
              value={draft.prompt}
              onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
              placeholder="What should the candidate design?"
            />
          </label>
          <label>
            Checklist <small>One topic per line, up to 12</small>
            <textarea
              rows={3}
              maxLength={1500}
              value={draft.tasks}
              onChange={(e) => setDraft({ ...draft, tasks: e.target.value })}
              placeholder={"Requirements\nData model\nTradeoffs"}
            />
          </label>
          <button className="primary full" disabled={busy}>
            <Plus />
            Create board
          </button>
        </form>
      </div>
    </>
  );
}
function App() {
  const [account, setAccount] = useState<{
    user: User | null;
    local: boolean;
    member: boolean;
  }>();
  const [error, setError] = useState("");
  function refresh() {
    setError("");
    Promise.all([
      api("me"),
      boardId ? boardApi("member", {}) : Promise.resolve({ member: false }),
    ])
      .then(([me, access]) => setAccount({ ...me, ...access }))
      .catch((e) => setError(e.message));
  }
  useEffect(refresh, []);
  async function logout() {
    await api("auth/sign-out", {});
    refresh();
  }
  if (error)
    return (
      <div className="center">
        <section>
          <p role="alert">{error}</p>
          <a href="/">Return home</a>
        </section>
      </div>
    );
  if (!account) return <div className="center">Opening ShareDraw…</div>;
  if (!boardId && account.user)
    return <Home user={account.user} logout={logout} />;
  if (!account.member) return <Login local={account.local} refresh={refresh} />;
  return (
    <Suspense fallback={<div className="center">Opening board…</div>}>
      <Room />
    </Suspense>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
