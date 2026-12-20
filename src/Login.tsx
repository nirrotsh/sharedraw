import { useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { api, boardId, emailAuth, type Account } from "./api";
import { Poster } from "./Poster";

const labels = {
  login: "Sign in",
  register: "Create account",
  forgot: "Send reset link",
  reset: "Set new password",
};
type Mode = keyof typeof labels;
const query = new URLSearchParams(location.search);
const token = query.get("token");
export async function google(link = false) {
  const { url } = await api(link ? "auth/link-social" : "auth/sign-in/social", {
    callbackURL: location.pathname,
  });
  location.assign(url);
}

export function Login({ account }: { account: Account }) {
  const [mode, setMode] = useState<Mode>(token ? "reset" : "login");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [note, setNote] = useState(
    query.has("verified") && !query.has("error")
      ? "Email verified. Sign in to continue."
      : "",
  );
  const [error, setError] = useState(
    query.has("error")
      ? "This link or sign-in failed. Try again or sign in with your original method."
      : "",
  );
  function change(next: Mode) {
    setMode(next);
    setError("");
    setNote("");
    setPreview("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    change(mode);
    try {
      switch (mode) {
        case "register":
          await emailAuth(
            "sign-up/email",
            { ...fields, callbackURL: location.pathname + "?verified=1" },
            setPreview,
          );
          setNote(
            "Check your email for a verification link. If you already have an account, sign in.",
          );
          setMode("login");
          break;
        case "forgot":
          await emailAuth(
            "request-password-reset",
            { ...fields, redirectTo: location.pathname },
            setPreview,
          );
          setNote("If an account exists, check your email for a reset link.");
          break;
        case "reset":
          await emailAuth(
            "reset-password",
            { token, newPassword: fields.password },
            setPreview,
          );
          history.replaceState(null, "", location.pathname);
          setMode("login");
          setNote("Password updated. Sign in to continue.");
          break;
        case "login":
          await emailAuth(
            "sign-in/email",
            { ...fields, callbackURL: location.pathname },
            setPreview,
          );
          location.replace(location.pathname);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const login = mode === "login",
    register = mode === "register";
  return (
    <div className="entry">
      <Poster />
      <div className="center">
        <form className="login" onSubmit={submit}>
          <h2>
            {login
              ? "Welcome to ShareDraw"
              : mode === "forgot"
                ? "Reset password"
                : labels[mode]}
          </h2>
          <p>
            {boardId
              ? "Sign in to open the shared board."
              : "Your boards, wherever you sign in."}
          </p>
          {account.local && (
            <small>
              Local demo · Verification and reset links appear here.
            </small>
          )}
          {note && (
            <p className="notice" role="status">
              {note}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {preview && (
            <a className="notice" href={preview}>
              Open local email
            </a>
          )}
          {(login || register) && account.google && (
            <>
              <button
                type="button"
                className="full outline"
                disabled={busy}
                onClick={() => google().catch((e) => setError(e.message))}
              >
                Continue with Google
              </button>
              {account.email && <div className="divider">or use email</div>}
            </>
          )}
          {!account.email && !account.google && (
            <p role="alert">
              Sign-in needs an email provider or Google credentials.
            </p>
          )}
          {account.email && (
            <>
              <div key={mode}>
                {register && (
                  <label>
                    Your name
                    <input
                      name="name"
                      autoComplete="name"
                      maxLength={40}
                      required
                    />
                  </label>
                )}
                {mode !== "reset" && (
                  <label>
                    Email
                    <input
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                    />
                  </label>
                )}
                {mode !== "forgot" && (
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      minLength={8}
                      maxLength={128}
                      placeholder={login ? undefined : "At least 8 characters"}
                      autoComplete={login ? "current-password" : "new-password"}
                      required
                    />
                  </label>
                )}
              </div>
              <button className="full primary" disabled={busy}>
                {busy ? "Working…" : labels[mode]} <ArrowRight />
              </button>
              <div className="row login-actions">
                {login ? (
                  <>
                    <button type="button" onClick={() => change("register")}>
                      Create account
                    </button>
                    <button type="button" onClick={() => change("forgot")}>
                      Forgot password?
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => change("login")}>
                    Back to sign in
                  </button>
                )}
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
