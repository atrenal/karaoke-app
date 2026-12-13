"use client";

// Gives a screen its party connection and the latest state. The socket opens after
// mount, so server rendering never connects.
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Screen } from "@karaoke/shared";
import { openBrowserParty } from "./browser";
import type { PartyConnection, PartyState } from "./connection";

const INITIAL: PartyState = {
  status: "connecting",
  connected: false,
  snapshot: null,
  offsetMs: 0,
  notice: null,
  setupError: null,
};

type PartyContextValue = {
  connection: PartyConnection | null;
  state: PartyState;
};

const PartyContext = createContext<PartyContextValue>({
  connection: null,
  state: INITIAL,
});

const noSubscribe = () => () => {};
const initialState = () => INITIAL;

export function PartyProvider({
  screen,
  children,
}: {
  screen: Screen;
  children: ReactNode;
}) {
  const [connection, setConnection] = useState<PartyConnection | null>(null);
  useEffect(() => {
    const party = openBrowserParty(screen);
    setConnection(party.connection);
    return () => party.close();
  }, [screen]);
  const state = useSyncExternalStore(
    connection?.subscribe ?? noSubscribe,
    connection?.getState ?? initialState,
    initialState
  );
  return (
    <PartyContext.Provider value={{ connection, state }}>
      {children}
    </PartyContext.Provider>
  );
}

export function useParty(): PartyContextValue {
  return useContext(PartyContext);
}

/** Server time, re-read every `everyMs` while mounted (for countdowns and progress). */
export function useServerNow(everyMs = 250): number {
  const { state } = useParty();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now + state.offsetMs;
}
