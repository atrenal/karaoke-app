import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock CSS imports (globals.css triggers PostCSS which fails in test env)
vi.mock("@/app/globals.css", () => ({}));

// Mock next/font/google to avoid font loading in tests
vi.mock("next/font/google", () => ({
  Geist: () => ({
    variable: "--font-geist-sans",
  }),
  Geist_Mono: () => ({
    variable: "--font-geist-mono",
  }),
}));

import RootLayout, { metadata } from "@/app/layout";

describe("RootLayout", () => {
  it("renders children within the layout", () => {
    render(
      <RootLayout>
        <div data-testid="child-content">Hello World</div>
      </RootLayout>
    );

    expect(screen.getByTestId("child-content")).toBeInTheDocument();
    expect(screen.getByText("Hello World")).toBeInTheDocument();
  });

  it("renders multiple children correctly", () => {
    render(
      <RootLayout>
        <div data-testid="first">First</div>
        <div data-testid="second">Second</div>
      </RootLayout>
    );

    expect(screen.getByTestId("first")).toBeInTheDocument();
    expect(screen.getByTestId("second")).toBeInTheDocument();
  });

  it("renders without crashing when children are text nodes", () => {
    render(<RootLayout>Simple text content</RootLayout>);

    expect(screen.getByText("Simple text content")).toBeInTheDocument();
  });

  it("renders without crashing when children are empty", () => {
    const { container } = render(<RootLayout>{null}</RootLayout>);

    expect(container).toBeTruthy();
  });

  it("no longer advertises Jellyfin", () => {
    expect(JSON.stringify(metadata)).not.toMatch(/jellyfin/i);
  });
});
