import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { api } from "./api";
import type { Board } from "./shared";

export function Create({
  source,
  includeDrawing = false,
}: {
  source?: Pick<Board, "id" | "title">;
  includeDrawing?: boolean;
}) {
  const [voting, setVoting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({
    title: includeDrawing ? "" : (source?.title ?? ""),
    prompt: "",
    tasks: "",
  });
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { id } = await api("boards", {
        ...(source
          ? { sourceId: source.id, includeDrawing, title: draft.title }
          : {
              ...draft,
              drawing: voting ? ("eurovision" as const) : undefined,
            }),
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
          {includeDrawing ? (
            <>
              Copy the current drawing, prompt and checklist from{" "}
              <strong>{source.title}</strong>. Edits to the new board won’t
              change the original.
            </>
          ) : (
            "Reuse the prompt and checklist on a blank board."
          )}{" "}
          The timer and checklist reset. Access and snapshots won’t be copied.
        </p>
      ) : (
        <div className="examples">
          <button
            type="button"
            className="example"
            onClick={() => {
              setVoting(false);
              setDraft({
                title: "URL shortener",
                prompt:
                  "Design a service that turns a long URL into a short link. Walk through a redirect when the cache is cold.",
                tasks: "Redirect flow\nUnique short codes\nExpired links",
              });
            }}
          >
            Use example · URL shortener
          </button>
          <button
            type="button"
            className="example"
            onClick={() => {
              setVoting(true);
              setDraft({
                title: "Eurovision voting",
                prompt:
                  "A mobile app sends each vote to a Java server, which increments the vote count for a country in MySQL. The system breaks when 300 million people try to vote within a few minutes. What goes wrong? Redesign it to count votes accurately under that load.",
                tasks:
                  "Identify bottlenecks\nDesign for peak traffic\nVerify vote totals",
              });
            }}
          >
            Eurovision example
          </button>
        </div>
      )}
      {voting && (
        <p>
          Includes an editable drawing of the voting system.{" "}
          <button
            type="button"
            className="example"
            onClick={() => setVoting(false)}
          >
            Remove drawing
          </button>
        </p>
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
