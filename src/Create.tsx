import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { api } from "./api";
import type { Board } from "./shared";

export function Create({ source }: { source?: Pick<Board, "id" | "title"> }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({
    title: source?.title ?? "",
    prompt: "",
    tasks: "",
  });
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { id } = await api("boards", {
        ...(source ? { sourceId: source.id, title: draft.title } : draft),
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
      {source ? (
        <p>
          Reuse the prompt and checklist on a blank board with a fresh timer.
          Access and snapshots won’t be copied.
        </p>
      ) : (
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
      )}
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
      {!source && (
        <>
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
        </>
      )}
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
