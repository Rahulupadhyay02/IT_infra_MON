// Invalidation only. The browser obtains every reading via the same authorized REST routes.
export function subscribeLive(getToken: () => Promise<string | undefined>, refresh: () => void,
                              connected: (value: boolean) => void) {
  let closed = false;
  let retry = 1000;
  let socket: WebSocket | undefined;
  let timer: number;
  let deadline: number;

  function schedule() {
    window.clearTimeout(deadline);
    if (closed) return;
    connected(false);
    timer = window.setTimeout(connect, retry + Math.random() * 500);
    retry = Math.min(30000, retry * 2);
  }

  async function connect() {
    try {
      const token = await getToken();
      if (closed) return;
      if (!token) return schedule();
      const url = new URL('/api/v1/live', location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      socket = ws;
      deadline = window.setTimeout(() => ws.close(), 12000);
      ws.onopen = () => { if (!closed) ws.send(token); };
      ws.onclose = schedule;
      ws.onmessage = event => {
        if (closed) return;
        window.clearTimeout(deadline);
        deadline = window.setTimeout(() => ws.close(), 35000);
        let kind: string;
        try { kind = JSON.parse(event.data).type; } catch { ws.close(); return; }
        if (kind === 'ready') {
          retry = 1000;
          connected(true);
        }
        if (kind === 'ready' || kind === 'refresh') refresh();
      };
    } catch { schedule(); }
  }

  void connect();
  return () => {
    closed = true;
    window.clearTimeout(deadline);
    window.clearTimeout(timer);
    socket?.close();
  };
}
