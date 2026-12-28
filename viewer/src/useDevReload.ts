import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Credentials } from './CredentialsContext.js';
import {
  clearConsoleLogs as clearConsoleBuffer,
  getConsoleLogs,
  subscribeConsole,
  type ConsoleEntry,
} from './consoleCapture.js';

export type { ProxyLogEntry } from '@shared/lib/proxy.js';
import { type ProxyLogEntry } from '@shared/lib/proxy.js';

type ServerMessage =
  | { type: 'rebuild' }
  | { type: 'log'; message: string }
  | { type: 'proxy-log'; entry?: ProxyLogEntry; message?: string }
  | {
      type: 'credentials-updated';
      credentials: Partial<Credentials> | null;
      activeProfile?: string | null;
    };

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 10_000;

// Cap each live log buffer so a noisy plugin (or a long-running session) can't
// grow state unboundedly — the sidebar only shows the most recent anyway.
const LOG_BUFFER_LIMIT = 500;

export function useDevReload(): {
  buildLogs: string[];
  proxyLogs: ProxyLogEntry[];
  consoleLogs: readonly ConsoleEntry[];
  clearConsoleLogs: () => void;
  serverCredentials: Partial<Credentials> | null;
  serverActiveProfile: string | null;
} {
  const queryClient = useQueryClient();
  const [buildLogs, setBuildLogs] = useState<string[]>([]);
  const [proxyLogs, setProxyLogs] = useState<ProxyLogEntry[]>([]);
  const consoleLogs = useSyncExternalStore(subscribeConsole, getConsoleLogs);
  const [serverCredentials, setServerCredentials] = useState<Partial<Credentials> | null>(null);
  const [serverActiveProfile, setServerActiveProfile] = useState<string | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = INITIAL_BACKOFF_MS;
    let cancelled = false;

    const handleMessage = (event: MessageEvent): void => {
      let msg: ServerMessage;

      try {
        msg = JSON.parse(event.data as string) as ServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'rebuild') {
        void queryClient.invalidateQueries({ queryKey: ['bundle'] });
        void queryClient.invalidateQueries({ queryKey: ['source-tree'] });
        void queryClient.invalidateQueries({ queryKey: ['source-file'] });
      } else if (msg.type === 'log') {
        setBuildLogs((prev) => [...prev, msg.message].slice(-LOG_BUFFER_LIMIT));
      } else if (msg.type === 'proxy-log') {
        const entry: ProxyLogEntry = msg.entry ?? {
          kind: 'info',
          message: msg.message ?? '',
        };

        setProxyLogs((prev) => [...prev, entry].slice(-LOG_BUFFER_LIMIT));
      } else {
        setServerCredentials(msg.credentials);
        setServerActiveProfile(msg.activeProfile ?? null);
      }
    };

    const scheduleReconnect = (): void => {
      if (cancelled || reconnectTimer !== null) {
        return;
      }

      const delay = backoff;

      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);

      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = (): void => {
      if (cancelled) {
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}`);

      ws = socket;

      socket.addEventListener('open', () => {
        backoff = INITIAL_BACKOFF_MS;
      });
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('close', () => {
        if (ws === socket) {
          ws = null;
        }

        scheduleReconnect();
      });
      socket.addEventListener('error', () => {
        // Let 'close' handle reconnection — just force the socket shut.
        socket.close();
      });
    };

    const reconnectNow = (): void => {
      if (cancelled) {
        return;
      }

      if (ws !== null && ws.readyState === WebSocket.OPEN) {
        return;
      }

      backoff = INITIAL_BACKOFF_MS;

      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }

      if (ws !== null && ws.readyState === WebSocket.CONNECTING) {
        return;
      }

      connect();
    };

    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        reconnectNow();
      }
    };

    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', onVisibilityChange);

    connect();

    return () => {
      cancelled = true;

      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }

      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);

      ws?.close();
      ws = null;
    };
  }, [queryClient]);

  const clearConsoleLogs = (): void => {
    clearConsoleBuffer();
  };

  return {
    buildLogs,
    proxyLogs,
    consoleLogs,
    clearConsoleLogs,
    serverCredentials,
    serverActiveProfile,
  };
}
