import { lazy, Suspense, useState, useEffect } from "react";
import { LogOut } from "lucide-react";
import { api, boardId, boardApi, guestId, type Account } from "./api";
import { Brand } from "./Poster";
import { Invitations } from "./Invitations";
import { Login } from "./Login";
import { Join } from "./Join";
import { Home } from "./Home";
import "./style.css";
import { createRoot } from "react-dom/client";
const Room = lazy(() => import("./Room"));

function App() {
  const [account, setAccount] = useState<Account & { member: boolean }>();
  const [error, setError] = useState("");
  useEffect(() => {
    async function load() {
      const me = guestId ? { user: null, google: false } : await api("me");
      // Serialize first visits so two tabs cannot overwrite each other's guest cookie.
      const membership = () => boardApi("member", {});
      const member = !!(
        (guestId || me.user) &&
        boardId &&
        (
          await (guestId && navigator.locks
            ? navigator.locks.request("sharedraw-guest", membership)
            : membership())
        ).member
      );
      setAccount({ ...me, member });
    }
    load().catch((e) => setError(e.message));
  }, []);
  async function logout() {
    try {
      await api("auth/sign-out", {});
      location.replace("/");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (error)
    return (
      <div className="center">
        <section>
          <p role="alert">{error}</p>
          {guestId ? (
            <a href={location.href}>Reopen invitation</a>
          ) : (
            <a href="/">Return home</a>
          )}
        </section>
      </div>
    );
  if (!account) return <div className="center">Opening ShareDraw…</div>;

  if (account.member)
    return (
      <Suspense fallback={<div className="center">Opening board…</div>}>
        {!guestId && <Invitations />}
        <Room />
      </Suspense>
    );
  if (guestId)
    return (
      <div className="center">
        <section className="card">
          <Brand />
          <h2>Join as a guest</h2>
          <p>
            Enter the code from the board owner. Use this browser to rejoin
            during your visit.
          </p>
          <Join />
        </section>
      </div>
    );
  if (!account.user) return <Login configured={account.google} />;
  const invitation =
    boardId && new URLSearchParams(location.search).get("invitation");
  return (
    <>
      {!invitation && <Invitations />}
      <header>
        <Brand />
        <span className="grow" />
        <small>{account.user.name}</small>
        <button onClick={logout} title="Sign out">
          <LogOut />
        </button>
      </header>
      {boardId ? (
        <div className="center">
          <section className="card">
            <h2>Join shared board</h2>
            {invitation ? <Invitations target={invitation} /> : <Join />}
            <a href="/">Back to my boards</a>
          </section>
        </div>
      ) : (
        <Home />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
