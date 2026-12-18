import { lazy, Suspense, useState, useEffect, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Plus,
  ArrowUpRight,
  Clock3,
  LogOut,
  Layers,
  PenLine,
} from "lucide-react";
import { api, boardId, invite, boardApi } from "./api";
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
  const [email, setEmail] = useState(""),
    [sent, setSent] = useState(false),
    [code, setCode] = useState(""),
    [hint, setHint] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!sent) {
        const data = await api("auth/email-otp/send-verification-otp", {
          email,
          type: "sign-in",
          boardId,
          invite,
        });
        setSent(true);
        setHint(data.code ?? "");
      } else {
        await api("auth/sign-in/email-otp", {
          email,
          otp: code,
          boardId,
          invite,
        });
        refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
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
          <h2>
            {sent
              ? "Check your code"
              : boardId
                ? "Join the interview"
                : "Sign in to ShareDraw"}
          </h2>
          <p>
            {sent
              ? "Enter the six-digit code for " + email
              : boardId
                ? "Use the email your interviewer invited."
                : "Interviewers can sign in here. Guests should open their board link."}
          </p>
          {sent ? (
            <>
              <label>
                Sign-in code
                <input
                  autoFocus
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              {hint && (
                <p className="notice">
                  Local test code <strong>{hint}</strong>
                </p>
              )}
            </>
          ) : (
            <label>
              Email address
              <input
                required
                autoComplete="email"
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary full" disabled={busy}>
            {busy ? "Working…" : sent ? "Sign in" : "Send code"} <ArrowRight />
          </button>
          {sent ? (
            <button
              type="button"
              className="full"
              onClick={() => {
                setSent(false);
                setCode("");
                setError("");
              }}
            >
              Use another email
            </button>
          ) : (
            local && (
              <p className="notice">
                Local demo · Use <b>host@example.com</b> to create boards. Use a
                different email for each guest.
              </p>
            )
          )}
        </form>
      </div>
    </div>
  );
}
function Home({ user, logout }: { user: User; logout: () => void }) {
  const [boards, setBoards] = useState<Board[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ title: "", prompt: "", tasks: "" });
  useEffect(() => {
    if (user.host)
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
        <small>{user.email}</small>
        <button onClick={logout} title="Sign out">
          <LogOut />
        </button>
      </header>
      {user.host ? (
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
                    <small>
                      Expires {new Date(b.expires).toLocaleString()}
                    </small>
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
      ) : (
        <div className="center">
          <section className="card">
            <Clock3 />
            <h2>Waiting for an invitation</h2>
            <p>Open the link from your interviewer to join a board.</p>
          </section>
        </div>
      )}
    </>
  );
}
function App() {
  const [account, setAccount] = useState<{
      user: User | null;
      local: boolean;
    }>(),
    [error, setError] = useState(""),
    [joining, setJoining] = useState(false),
    [joined, setJoined] = useState(!invite);
  function refresh() {
    api("me")
      .then(setAccount)
      .catch((e) => setError(e.message));
  }
  useEffect(refresh, []);
  async function logout() {
    await api("auth/sign-out", {});
    setAccount(undefined);
    setError("");
    refresh();
  }
  if (!account)
    return <div className="center">{error || "Opening ShareDraw…"}</div>;
  if (!account.user) return <Login local={account.local} refresh={refresh} />;
  if (!boardId) return <Home user={account.user} logout={logout} />;
  if (!joined)
    return (
      <div className="center">
        <section className="card">
          <Brand />
          <h2>Join this interview?</h2>
          <p>Signed in as {account.user.email}</p>
          {error && <p role="alert">{error}</p>}
          <button
            className="primary"
            disabled={joining}
            onClick={async () => {
              setJoining(true);
              try {
                const { member } = await boardApi("member", {});
                if (!member) await boardApi("join", { secret: invite });
                setJoined(true);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setJoining(false);
              }
            }}
          >
            Join board
          </button>
          <button disabled={joining} onClick={logout}>
            Switch account
          </button>
        </section>
      </div>
    );
  return (
    <Suspense fallback={<div className="center">Opening board…</div>}>
      <Room />
    </Suspense>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
