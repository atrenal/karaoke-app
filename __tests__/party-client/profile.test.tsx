import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_EVENTS } from "@karaoke/shared";
import { PhoneApp } from "@/components/phone/PhoneApp";
import { ALICE, snapshot } from "./fixtures";
import {
  fakeConnection,
  resetParty,
  setParty,
  type FakeConnection,
} from "./mockParty";

vi.mock("@/party/PartyProvider", () => import("./mockParty"));

let connection: FakeConnection;
beforeEach(() => {
  resetParty();
  localStorage.clear();
  connection = fakeConnection();
  setParty(
    {
      status: "joined",
      snapshot: snapshot({
        you: { guestId: ALICE.id, screen: "phone", tvRole: null },
        queue: { scope: "guest", upcoming: [], mine: [], later: [], total: 0 },
      }),
    },
    connection
  );
  render(<PhoneApp />);
  fireEvent.click(screen.getByTestId("edit-profile-button"));
});

describe("phone profile editor", () => {
  it("starts from my name and icon", () => {
    expect(screen.getByTestId("profile-name-input")).toHaveValue(ALICE.name);
    expect(
      screen.getByRole("button", { name: `Icon ${ALICE.avatarEmoji}` })
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("saves a new name and icon, then closes", async () => {
    fireEvent.change(screen.getByTestId("profile-name-input"), {
      target: { value: "  Ali  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Icon 🦊" }));
    fireEvent.click(screen.getByTestId("profile-save-button"));
    await waitFor(() =>
      expect(screen.queryByTestId("profile-editor")).toBeNull()
    );
    expect(connection.act).toHaveBeenCalledWith(CLIENT_EVENTS.updateProfile, {
      name: "Ali",
      avatarEmoji: "🦊",
    });
  });

  it("keeps the editor open and shows a refusal", async () => {
    connection.replies[CLIENT_EVENTS.updateProfile] = {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "That name is too long",
    };
    fireEvent.click(screen.getByTestId("profile-save-button"));
    expect(await screen.findByTestId("profile-error")).toHaveTextContent(
      "That name is too long"
    );
    expect(screen.getByTestId("profile-editor")).toBeInTheDocument();
  });

  it("can't save an empty name, and cancel closes without saving", () => {
    fireEvent.change(screen.getByTestId("profile-name-input"), {
      target: { value: "   " },
    });
    expect(screen.getByTestId("profile-save-button")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("profile-editor")).toBeNull();
    expect(connection.act).not.toHaveBeenCalled();
  });
});
