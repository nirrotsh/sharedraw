import { useState } from "react";
import { api, boardId } from "./api";
import { Poster } from "./Poster";

export function Login({ configured }: { configured: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    new URLSearchParams(location.search).has("error")
      ? "Google sign-in didn’t finish. Please try again."
      : "",
  );

  async function signIn() {
    setBusy(true);
    setError("");
    try {
      const { url } = await api("auth/sign-in/social", {
        callbackURL: location.pathname + location.search,
      });
      location.assign(url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="entry">
      <Poster />
      <div className="center">
        <section className="login">
          <h2>Welcome to ShareDraw</h2>
          <p>
            {boardId
              ? "Sign in to open the shared board."
              : "Sign in to create a board or pick up where you left off."}
          </p>
          <button
            className="full outline"
            disabled={busy || !configured}
            onClick={signIn}
          >
            {busy ? "Opening Google…" : "Continue with Google"}
          </button>
          {!configured && (
            <p role="alert">
              Google sign-in hasn’t been configured for this site.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </div>
  );
}
