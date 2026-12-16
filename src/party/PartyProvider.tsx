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
import { installLogCapture, logConnection, logNotice } from "./logs";
import { INITIAL_PARTY_STATE } from "./types";
import type { PartyConnection, PartyState } from "./connection";

const INITIAL: PartyState = INITIAL_PARTY_STATE;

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
    installLogCapture(screen);
    const party = openBrowserParty(screen);
    setConnection(party.connection);
    return () => party.close();
  }, [screen]);
  const state = useSyncExternalStore(
    connection?.subscribe ?? noSubscribe,
    connection?.getState ?? initialState,
    initialState
  );
  usePartyLog(state);
  return (
    <PartyContext.Provider value={{ connection, state }}>
      {children}
    </PartyContext.Provider>
  );
}

/** Notices and lost connections go in this screen's log for the "Copy logs" report. */
function usePartyLog({ notice, connected, status }: PartyState) {
  useEffect(() => logNotice(notice), [notice]);
  useEffect(() => logConnection(connected, status), [connected, status]);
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
