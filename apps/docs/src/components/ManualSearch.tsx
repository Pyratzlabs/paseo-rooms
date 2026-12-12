import type { PropSidebar } from "@docusaurus/plugin-content-docs";
import { useDocsSidebar } from "@docusaurus/plugin-content-docs/client";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

const MAX_RESULTS = 8;

const searchTerms: Record<string, string> = {
  intro:
    "overview getting started collaboration teammate live coding conversation",
  "tutorials/share-your-first-room":
    "invite join host name start demo share session auto tagged mention people only multiple choice question markdown image",
  "how-to/install-the-plugin":
    "desktop daemon cli npm setup update upgrade when idle reload install",
  "how-to/bring-an-external-agent":
    "codex claude chatgpt paseo bring my agent second another session multiple agents pairing code copy command terminal connector save and leave bring back context recap handoff saved room notes",
  "how-to/manage-share-links": "invite revoke close sharing permissions token",
  "how-to/choose-a-client-and-relay":
    "origin settings public private browser frontend websocket pyratz labs github pages inline picker",
  "how-to/run-your-own-relay":
    "self host self-hosted docker compose tls proxy deployment",
  "how-to/publish-github-pages":
    "static frontend deployment workflow ci cd actions",
  "how-to/migrate-hosted-domain":
    "dns hostname tls cutover rollback deployment",
  "protocol-v2":
    "protocol encryption e2ee token handshake cryptography websocket",
  "explanation/architecture": "host browser relay diagram lifecycle workspace",
  "explanation/security-and-privacy":
    "encryption e2ee capability token metadata trust permission owner approval question plan tools chat only",
  "explanation/why-rooms": "background collaboration use cases team agents",
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

type SearchPage = {
  href: string;
  title: string;
  category: string;
  heading: string;
  searchable: string;
};

function sidebarPages(items: PropSidebar, category = ""): SearchPage[] {
  return items.flatMap((item) => {
    if (item.type === "category") return sidebarPages(item.items, item.label);
    if (
      item.type !== "link" ||
      item.unlisted ||
      !item.href.startsWith("/") ||
      item.href.startsWith("//")
    )
      return [];
    const keywords = item.docId ? searchTerms[item.docId] : undefined;
    return [
      {
        href: item.href,
        title: item.label,
        category,
        heading: fold(item.label),
        searchable: fold([item.label, category, item.href, keywords].join(" ")),
      },
    ];
  });
}

export default function ManualSearch() {
  const sidebar = useDocsSidebar()?.items;
  const pages = useMemo(() => sidebarPages(sidebar ?? []), [sidebar]);
  const [query, setQuery] = useState("");
  const inputId = useId();
  const resultsId = `${inputId}-results`;
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);

  const words = fold(query).split(" ").filter(Boolean);
  const matches = words.length
    ? pages
        .filter((page) => words.every((word) => page.searchable.includes(word)))
        .map((page) => ({
          page,
          score: words.filter((word) => page.heading.includes(word)).length,
        }))
        .sort((left, right) => right.score - left.score)
    : [];
  const shown = matches.slice(0, MAX_RESULTS);
  const status =
    words.length === 0
      ? ""
      : matches.length === 0
        ? "No matching pages. Try a different term."
        : shown.length < matches.length
          ? `Showing ${shown.length} of ${matches.length} results`
          : matches.length === 1
            ? "1 result"
            : `${matches.length} results`;

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing
    )
      return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
      input.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    const links = Array.from(results.current?.querySelectorAll("a") ?? []);
    if (!links.length) return;
    const editing = event.target === input.current;
    const index = links.findIndex((link) => event.target === link);
    if (!editing && index < 0) return;
    if (event.key === "Enter") {
      if (editing) {
        event.preventDefault();
        links[0].click();
      }
      return;
    }
    event.preventDefault();
    if (event.key === "ArrowDown")
      links[Math.min(index + 1, links.length - 1)].focus();
    else (index <= 0 ? input.current : links[index - 1])?.focus();
  }

  if (!pages.length) return null;

  return (
    <div
      className="rooms-doc-search"
      role="search"
      aria-label="Manual"
      onKeyDown={handleKeys}
    >
      <label htmlFor={inputId}>Search documentation</label>
      <div className="rooms-doc-search-field">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m16.5 16.5 4 4" />
        </svg>
        <input
          id={inputId}
          ref={input}
          type="search"
          maxLength={200}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="rooms-doc-search-input"
          placeholder="Invite, relay, plugin…"
          aria-controls={shown.length ? resultsId : undefined}
          autoComplete="off"
        />
      </div>
      <p
        className={
          words.length && !matches.length
            ? "rooms-doc-search-empty"
            : "rooms-doc-search-status"
        }
        role="status"
      >
        {status}
      </p>
      {shown.length > 0 && (
        <ul className="rooms-doc-search-results" id={resultsId} ref={results}>
          {shown.map(({ page }) => (
            <li key={page.href}>
              <a href={page.href}>
                <strong>{page.title}</strong>
                {page.category && <small>{page.category}</small>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
