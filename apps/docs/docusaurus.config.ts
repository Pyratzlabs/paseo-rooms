import type { Config } from "@docusaurus/types";
import type * as Preset from "@docusaurus/preset-classic";

const config: Config = {
  title: "Paseo Rooms",
  tagline: "Share a live coding session",
  favicon: "img/favicon.svg",
  url: "https://paseo-rooms.pyratz.com",
  baseUrl: "/docs/",
  organizationName: "pyratzlabs",
  projectName: "paseo-rooms",
  onBrokenLinks: "throw",
  markdown: { hooks: { onBrokenMarkdownLinks: "throw" } },
  i18n: { defaultLocale: "en", locales: ["en"] },
  presets: [
    [
      "classic",
      {
        docs: {
          path: "../../docs",
          routeBasePath: "/",
          sidebarPath: "./sidebars.ts",
          exclude: ["design.md", "plan.md", "web-ui.md"],
        },
        blog: false,
        theme: { customCss: "./src/css/custom.css" },
      } satisfies Preset.Options,
    ],
  ],
  themeConfig: {
    colorMode: { respectPrefersColorScheme: true },
    navbar: {
      title: "Paseo Rooms",
      logo: { alt: "Paseo Rooms", src: "img/logo.svg" },
      items: [
        {
          to: "/",
          label: "Manual",
          position: "left",
          className: "rooms-doc-manual-link",
        },
        {
          href: "https://github.com/Pyratzlabs/paseo-rooms",
          label: "GitHub",
          position: "right",
        },
        {
          href: "https://paseo-rooms.pyratz.com/",
          label: "Open Paseo Rooms",
          position: "right",
          className: "rooms-doc-product-link",
        },
      ],
    },
    footer: {
      style: "dark",
      links: [
        {
          title: "Paseo Rooms",
          items: [
            { label: "Start sharing", to: "/tutorials/share-your-first-room" },
          ],
        },
        {
          title: "Project",
          items: [
            {
              label: "Source",
              href: "https://github.com/Pyratzlabs/paseo-rooms",
            },
            {
              label: "AGPL-3.0-or-later",
              href: "https://www.gnu.org/licenses/agpl-3.0.en.html",
            },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} Pyratz Labs.`,
    },
    prism: {
      theme: { plain: {}, styles: [] },
      darkTheme: { plain: {}, styles: [] },
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
