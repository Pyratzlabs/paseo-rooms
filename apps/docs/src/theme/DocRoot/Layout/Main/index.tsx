import { useDocsSidebar } from "@docusaurus/plugin-content-docs/client";
import { useLocation } from "@docusaurus/router";
import type { Props } from "@theme/DocRoot/Layout/Main";
import DocSidebarItems from "@theme/DocSidebarItems";
import OriginalMain from "@theme-original/DocRoot/Layout/Main";
import ManualSearch from "../../../../components/ManualSearch";

export default function ManualLayout({ children, ...props }: Props) {
  const sidebar = useDocsSidebar();
  const { pathname } = useLocation();

  return (
    <OriginalMain {...props}>
      <div className="rooms-manual-tools">
        {sidebar && (
          <details className="rooms-doc-mobile-nav" key={pathname}>
            <summary>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
              Browse documentation
              <svg
                className="rooms-doc-chevron"
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </summary>
            <nav
              className="rooms-doc-mobile-links"
              aria-label="Manual navigation"
            >
              <ul className="menu__list">
                <DocSidebarItems
                  items={sidebar.items}
                  activePath={pathname}
                  level={1}
                />
              </ul>
            </nav>
          </details>
        )}
        <ManualSearch />
      </div>
      {children}
    </OriginalMain>
  );
}
