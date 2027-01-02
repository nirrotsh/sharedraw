import { heartbeatReply, heartbeatRequest } from "./shared";

// Subscribe before reading so a change during the initial GET can't be lost.
// A failed upgrade still gets an HTTP snapshot, with backoff while offline.
export function watchInbox(refresh: () => void) {
  let socket: WebSocket | undefined;
  let timer: number;
  let delay = 2000;
  let stopped = false;

  function connect() {
    const url = new URL("/api/invitations/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const current = new WebSocket(url);
    socket = current;

    function disconnected() {
      if (stopped || current !== socket) return;
      socket = undefined;
      clearTimeout(timer);
      current.close();
      refresh();
      timer = window.setTimeout(connect, delay + Math.random() * 1000);
      delay = Math.min(delay * 2, 60000);
    }
    function heartbeat() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (current.readyState !== WebSocket.OPEN) return disconnected();
        current.send(heartbeatRequest);
        timer = window.setTimeout(disconnected, 10000);
      }, 30000);
    }

    timer = window.setTimeout(disconnected, 5000);
    current.onopen = () => {
      if (current !== socket) return;
      heartbeat();
      refresh();
    };
    current.onmessage = ({ data }) => {
      if (current !== socket) return;
      if (data === heartbeatReply) {
        delay = 2000;
        heartbeat();
      } else if (data === "changed") refresh();
    };
    current.onclose = ({ code }) => {
      if (code === 4003 && socket === current) {
        clearTimeout(timer);
        socket = undefined;
      } else disconnected();
    };
  }

  connect();
  window.addEventListener("focus", refresh);
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
    socket = undefined;
    window.removeEventListener("focus", refresh);
  };
}
