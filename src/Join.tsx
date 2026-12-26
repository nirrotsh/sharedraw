import { useRef, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import {
  ApiError,
  boardId,
  boardApi,
  guestQuery,
  boardIdFromPath,
} from "./api";
import { boardIdPattern } from "./shared";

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
