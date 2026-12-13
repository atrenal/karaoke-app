"use client";

import { TvApp } from "@/components/tv/TvApp";
import { PartyProvider } from "@/party/PartyProvider";

export default function TVDisplay() {
  return (
    <PartyProvider screen="tv">
      <TvApp />
    </PartyProvider>
  );
}
