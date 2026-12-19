import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "./api";

export function Hosts({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [hosts, setHosts] = useState<{ id: string; name: string }[]>([]);
  const [issued, setIssued] = useState<{ name?: string; key?: string }>({});
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  function load() {
    api("hosts")
      .then(setHosts)
      .catch((e) => setError(e.message));
  }
  useEffect(() => {
    ref.current?.showModal();
    load();
  }, []);
  async function change(
    action: "add" | "rotate" | "revoke",
    target?: { id: string; name: string },
  ) {
    if (
      target &&
      !confirm(
        action === "rotate"
          ? "Replace the key and sign out " + target.name + "?"
          : "Revoke access for " +
              target.name +
              "? Their boards will close to everyone within five minutes.",
      )
    )
      return;
    setError("");
    setCopied(false);
    setBusy(true);
    try {
      const result = await api("hosts", { action, id: target?.id, name });
      setIssued(result);
      setName("");
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className="hosts" onCancel={close}>
      <div className="row">
        <h2 className="grow">Manage hosts</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <p>
        Hosts can create boards and invite guests. Only you can manage hosts.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void change("add");
        }}
      >
        <label htmlFor="host-name">Host name</label>
        <div className="row">
          <input
            id="host-name"
            className="grow"
            required
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="primary" disabled={busy}>
            Add host
          </button>
        </div>
      </form>
      {issued.key && (
        <div className="notice">
          <strong>Private key for {issued.name}</strong>
          <p>Copy this key now and share it privately. It’s shown only once.</p>
          <input
            readOnly
            aria-label="New host key"
            onFocus={(e) => e.target.select()}
            value={issued.key}
          />
          <button
            className="full"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  "ShareDraw host sign-in\n" +
                    location.origin +
                    "/\nHost key: " +
                    issued.key,
                );
                setCopied(true);
              } catch {
                setError("Select the key to copy it manually.");
              }
            }}
          >
            {copied ? "Copied" : "Copy sign-in details"}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <h3>Registered hosts</h3>
      <div className="row">
        <b className="grow">You</b>
        <small>Owner</small>
      </div>
      {hosts.map((host) => (
        <div className="row host-entry" key={host.id}>
          <span className="grow">{host.name}</span>
          <button disabled={busy} onClick={() => change("rotate", host)}>
            Replace key
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() => change("revoke", host)}
          >
            Revoke
          </button>
        </div>
      ))}
    </dialog>
  );
}
