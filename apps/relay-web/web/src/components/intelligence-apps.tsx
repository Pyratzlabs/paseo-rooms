import type { ReactNode } from "react";

// Catalog order, destinations, and marks follow the Pyratz design system.
// https://gitlab.com/pyratzlabs/software/pyratz-design-system/-/blob/v1.0.0-dev.16/packages/react/src/suite-app-catalog.tsx
export const INTELLIGENCE_HOME = "https://pyratzcorp.com/en/intelligence";

interface IntelligenceApp {
  name: string;
  href: string;
  description: string;
  ink: string;
  tint: string;
  icon: ReactNode;
}

/*
 * Lucide 1.87.0 glyphs
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
const outlineIconProps = {
  viewBox: "0 0 24 24",
  "aria-hidden": true,
  focusable: "false",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

// Descriptions follow the application cards at https://pyratzcorp.com/en/intelligence.
export const intelligenceApps: readonly IntelligenceApp[] = [
  {
    name: "Pi",
    href: "https://mrchief.ai/",
    description:
      "Agents for research, drafts and recurring tasks, using the tools you authorise.",
    ink: "#4f2700",
    tint: "#fde6d6",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M12 8V4H8" />
        <rect width="16" height="12" x="4" y="8" rx="2" />
        <path d="M2 14h2" />
        <path d="M20 14h2" />
        <path d="M15 13v2" />
        <path d="M9 13v2" />
      </svg>
    ),
  },
  {
    name: "Echo",
    href: "https://echo.pyratz.com/",
    description:
      "Turn SEO and AEO findings into practical fixes, then compare audits over time.",
    ink: "#213c00",
    tint: "#e1f1d6",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" />
        <path d="M4 6h.01" />
        <path d="M2.29 9.62a10 10 0 1 0 19.02-1.27" />
        <path d="M16.24 7.76a6 6 0 1 0-8.01 8.91" />
        <path d="M12 18h.01" />
        <path d="M17.99 11.66a6 6 0 0 1-2.22 5.01" />
        <circle cx="12" cy="12" r="2" />
        <path d="m13.41 10.59 5.66-5.66" />
      </svg>
    ),
  },
  {
    name: "Rainmaker",
    href: "https://rainmaker.pyratz.com/",
    description:
      "Find the right buyers, prepare source-backed messages and track replies through to meetings.",
    ink: "#600036",
    tint: "#ffe2ec",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
        <path d="M16 14v6" />
        <path d="M8 14v6" />
        <path d="M12 16v6" />
      </svg>
    ),
  },
  {
    name: "Paseo Rooms",
    href: "https://paseo-rooms.pyratz.com/",
    description:
      "Bring your team into a coding session to plan, debug and build with the agent.",
    ink: "#664284",
    tint: "#f1e9ff",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        <path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1" />
      </svg>
    ),
  },
  {
    name: "CodeVoucher",
    href: "https://code-voucher.pyratz.com/",
    description:
      "Review agent-written code. Check the evidence before you merge.",
    ink: "#102e6b",
    tint: "#ddeeff",
    icon: "[cv]",
  },
  {
    name: "Public Grants MCP",
    href: "https://grants.mrchief.ai/",
    description:
      "Relevant funding and an application drafted with your AI agent.",
    ink: "#413000",
    tint: "#f4ead4",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M10 18v-7" />
        <path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z" />
        <path d="M14 18v-7" />
        <path d="M18 18v-7" />
        <path d="M3 22h18" />
        <path d="M6 18v-7" />
      </svg>
    ),
  },
  {
    name: "AdsGroom",
    href: "https://adsgroom.pyratz.com/",
    description:
      "From your website to Meta and Google campaigns, then to the optimisations you choose to apply.",
    ink: "#003c35",
    tint: "#daf1ed",
    icon: (
      <svg {...outlineIconProps}>
        <path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />
        <path d="M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14" />
        <path d="M8 6v8" />
      </svg>
    ),
  },
];
