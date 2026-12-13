"use client";

import { PWAInstaller } from "@/components/PWAInstaller";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { PartyProvider } from "@/party/PartyProvider";

export default function Home() {
  return (
    <PartyProvider screen="phone">
      <PhoneApp />
      <PWAInstaller />
    </PartyProvider>
  );
}
