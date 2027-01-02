import { watchInbox } from "./inbox";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  api,
  boardApi,
  boardId,
  confirmAccessAfterError,
} from "./api";
import type { Results } from "./contracts";
import { Join } from "./Join";
import type { Person } from "./shared";

export function CoInterviewers({
  people,
  refresh,
}: {
  people: Person[];
  refresh: () => void;
}) {
  const [settings, setSettings] = useState<Results["sharing"]>();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function load() {
    api("sharing")
      .then(setSettings)
      .catch((e) => setError(e.message));
  }
  useEffect(load, []);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  }
  function send(to: string) {
    void run(async () => {
      await boardApi("mail", { email: to.trim(), role });
      setNotice("Invitation sent to " + to);
      setEmail("");
    });
  }
  const recent = settings?.recent.filter(
    (e) =>
      e.includes(email.trim().toLowerCase()) &&
      !people.some((p) => p.email === e),
  );
  return (
    <>
      {settings &&
        (settings.connected ? (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(email);
              }}
            >
              <label>
                Email address
                <input
                  type="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="colleague@company.com"
                />
              </label>
              <div className="row">
                <select
                  className="grow"
                  aria-label="Permission"
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value === "viewer" ? "viewer" : "editor")
                  }
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button className="primary" disabled={busy}>
                  Send invite
                </button>
              </div>
            </form>
            {recent?.length ? (
              <>
                <h3>Recent co-interviewers</h3>
                {recent.map((e) => (
                  <div key={e} className="row person">
                    <span className="grow">{e}</span>
                    <button disabled={busy} onClick={() => send(e)}>
                      Invite
                    </button>
                    <button
                      disabled={busy}
                      aria-label={"Forget " + e}
                      onClick={() =>
                        run(async () => {
                          await api("forget", { email: e });
                          load();
                        })
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </>
            ) : null}
            <small>
              From {settings.email} ·{" "}
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api("disconnect", {});
                    load();
                  })
                }
              >
                Disconnect Gmail
              </button>
            </small>
          </>
        ) : (
          <>
            <p>
              Connect Gmail to send invitations from {settings.email}. ShareDraw
              only requests permission to send email.
            </p>
            <button
              disabled={busy}
              className="primary"
              onClick={() =>
                run(async () => {
                  const { url } = await api("auth/link-social", {
                    callbackURL: location.pathname + "?sharing=1",
                  });
                  location.assign(url);
                })
              }
            >
              Connect Gmail
            </button>
          </>
        ))}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Invitations({ target }: { target?: string }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [items, setItems] = useState<Results["invitations"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inbox, setInbox] = useState<
    "loading" | "ready" | "failed" | "unauthorized"
  >("loading");
  const revision = useRef(0);
  useEffect(() => {
    let stopped = false;
    let loading = false;
    let queued = false;
    let timer: number;
    async function refresh() {
      if (loading) {
        queued = true;
        return;
      }
      clearTimeout(timer);
      loading = true;
      const started = revision.current;
      try {
        const list = await api("invitations");
        if (!stopped && started === revision.current) {
          setItems(list);
          setInbox("ready");
          const expiry = Math.min(...list.map((item) => item.expiresInMs));
          if (Number.isFinite(expiry))
            timer = window.setTimeout(refresh, Math.max(1000, expiry));
        }
      } catch (error) {
        if (
          !stopped &&
          error instanceof ApiError &&
          [401, 403].includes(error.status)
        ) {
          stopped = true;
          unsubscribe();
          setItems([]);
          setInbox("unauthorized");
        } else if (!stopped) {
          if (started === revision.current) setInbox("failed");
          timer = window.setTimeout(refresh, 10000);
        }
      } finally {
        loading = false;
        if (!stopped && (queued || started !== revision.current)) {
          queued = false;
          void refresh();
        }
      }
    }
    const unsubscribe = watchInbox(() => void refresh());
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
  const item = target
    ? items.find((i) => i.id === target && i.board === boardId)
    : items.find((i) => !dismissed.includes(i.id));
  if (!item) {
    if (!target) return null;
    if (inbox === "loading") return <p>Checking invitation…</p>;
    if (inbox === "unauthorized")
      return <p>Reload and sign in to check this invitation.</p>;
    if (inbox === "failed")
      return (
        <>
          <p role="alert">
            Couldn’t check this invitation. We’ll retry automatically. You can
            also enter the key from the email.
          </p>
          <Join />
        </>
      );
    return (
      <>
        <p>
          No pending invitation found for this account. Sign in with the invited
          email address or enter the key from the latest invitation.
        </p>
        <Join />
      </>
    );
  }
  async function respond(accept: boolean) {
    if (!item) return;
    setBusy(true);
    setError("");
    const tab =
      accept && boardId && boardId !== item.board
        ? window.open("about:blank", "_blank")
        : null;
    try {
      await boardApi("respond", { id: item.id, accept }, item.board).catch(
        async (error) => {
          if (!accept) throw error;
          await confirmAccessAfterError(item.board, error);
        },
      );
      // Discard inbox snapshots requested before this decision completed.
      revision.current++;
      setItems((list) => list.filter((i) => i.id !== item.id));
      if (accept) (tab || window).location.assign("/board/" + item.board);
      else if (target) location.replace("/");
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const content = (
    <div className={target ? "notice" : "invitation-alert"} aria-live="polite">
      <strong>
        {item.sender} invited you to join as{" "}
        {item.role === "editor" ? "an editor" : "a viewer"}.
      </strong>
      <div className="row">
        <button
          className="primary"
          disabled={busy}
          onClick={() => respond(true)}
        >
          Accept &amp; join
        </button>
        <button disabled={busy} onClick={() => respond(false)}>
          Decline
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!target && (
        <button
          className="dismiss-invitation"
          aria-label="Dismiss invitation"
          title="Dismiss until reload"
          disabled={busy}
          onClick={() => {
            setDismissed((ids) => [...ids, item.id]);
            setError("");
          }}
        >
          ×
        </button>
      )}
    </div>
  );
  return target ? (
    content
  ) : (
    <div className="invitation-position">{content}</div>
  );
}
