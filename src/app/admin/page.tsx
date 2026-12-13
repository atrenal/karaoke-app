"use client";

import { AdminApp } from "@/components/admin/AdminApp";
import { PartyProvider } from "@/party/PartyProvider";

export default function AdminPage() {
  return (
    <PartyProvider screen="admin">
      <AdminApp />
    </PartyProvider>
  );
}
