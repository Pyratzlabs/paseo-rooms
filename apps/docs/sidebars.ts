import type { SidebarsConfig } from "@docusaurus/plugin-content-docs";

const sidebars: SidebarsConfig = {
  docs: [
    { type: "doc", id: "intro", label: "Manual overview" },
    {
      type: "category",
      label: "Start here",
      collapsible: false,
      items: ["how-to/install-the-plugin", "tutorials/share-your-first-room"],
    },
    {
      type: "category",
      label: "Share and manage rooms",
      collapsible: false,
      items: [
        "how-to/manage-share-links",
        "how-to/bring-an-external-agent",
        "how-to/choose-a-client-and-relay",
      ],
    },
    {
      type: "category",
      label: "Self-hosting",
      collapsible: false,
      items: [
        "how-to/run-your-own-relay",
        "how-to/publish-github-pages",
        "how-to/migrate-hosted-domain",
      ],
    },
    {
      type: "category",
      label: "Architecture and safety",
      collapsible: false,
      items: [
        "explanation/security-and-privacy",
        "explanation/architecture",
        "protocol-v2",
        "explanation/why-rooms",
      ],
    },
  ],
};

export default sidebars;
