"use client";

import { PhoneApp } from "@/components/phone/PhoneApp";
import { PartyProvider } from "@/party/PartyProvider";

export default function Home() {
  return (
    <PartyProvider screen="phone">
      <PhoneApp />
    </PartyProvider>
  );
}
