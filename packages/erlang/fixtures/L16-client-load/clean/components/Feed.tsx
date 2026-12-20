'use client';

import { useEffect, useRef, useState } from 'react';

export function Feed({ url, logUrl }: { url: string; logUrl: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const attempts = useRef(0);

  useEffect(() => {
    let socket: WebSocket;
    let closed = false;
    function connect() {
      socket = new WebSocket(url);
      socket.onopen = () => { attempts.current = 0; };
      socket.onmessage = (event) => setLines((all) => [...all.slice(-99), String(event.data)]);
      socket.onclose = () => {
        attempts.current += 1;
        if (!closed) setTimeout(connect, Math.min(30_000, 500 * 2 ** attempts.current) * (0.5 + Math.random()));
      };
    }
    connect();
    return () => { closed = true; socket.close(); };
  }, [url]);

  useEffect(() => {
    let log: WebSocket;
    let stopped = false;
    function open() {
      log = new WebSocket(logUrl);
      log.addEventListener('close', () => { if (!stopped) setTimeout(open, Math.min(30_000, 500 * 2 ** attempts.current) * (0.5 + Math.random())); });
    }
    open();
    return () => { stopped = true; log.close(); };
  }, [logUrl]);

  return <pre>{lines.join('\n')}</pre>;
}
