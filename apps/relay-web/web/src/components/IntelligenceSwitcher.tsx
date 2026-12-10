import { useCallback, useEffect, useId, useRef, useState } from "react";
import { intelligenceApps, INTELLIGENCE_HOME } from "./intelligence-apps";
import { IntelligenceMark } from "./RoomMark";
import "./intelligence-switcher.css";

export function IntelligenceSwitcher() {
  const [openBy, setOpenBy] = useState<"hover" | "click" | null>(null);
  const [tooltip, setTooltip] = useState<number | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const open = openBy !== null;

  const closeSwitcher = useCallback(() => {
    setOpenBy(null);
    setTooltip(null);
  }, []);

  function hideTooltip(index: number) {
    setTooltip((active) => (active === index ? null : active));
  }

  useEffect(() => {
    if (!open) return;

    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !wrapper.current?.contains(event.target)
      ) {
        closeSwitcher();
      }
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (tooltip !== null) {
        event.preventDefault();
        setTooltip(null);
        return;
      }
      if (wrapper.current?.contains(document.activeElement)) {
        event.preventDefault();
        trigger.current?.focus();
      }
      closeSwitcher();
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [closeSwitcher, open, tooltip]);

  return (
    <div
      className="intelligence-switcher"
      ref={wrapper}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          setOpenBy((current) => current ?? "hover");
        }
      }}
      onPointerLeave={() => {
        if (
          openBy === "hover" &&
          !panel.current?.contains(document.activeElement)
        ) {
          closeSwitcher();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) closeSwitcher();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="intelligence-trigger"
        aria-label="Pyratz Intelligence"
        aria-controls={panelId}
        aria-expanded={open}
        onClick={() => {
          if (openBy === "click") closeSwitcher();
          else setOpenBy("click");
        }}
      >
        <span className="intelligence-trigger-mark">
          <IntelligenceMark />
        </span>
        <span className="intelligence-wordmark">
          <strong>Pyratz</strong> Intelligence
        </span>
        <svg
          className="intelligence-chevron"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <nav
        className="intelligence-dropdown"
        id={panelId}
        ref={panel}
        aria-label="Pyratz Intelligence apps"
        hidden={!open}
      >
        {open && (
          <div className="intelligence-dropdown-panel">
            <a
              className="intelligence-home"
              href={INTELLIGENCE_HOME}
              target="_blank"
              rel="noopener noreferrer"
              onClick={closeSwitcher}
            >
              <span className="intelligence-home-mark">
                <IntelligenceMark />
              </span>
              <span className="intelligence-home-title">
                <strong>Pyratz Intelligence</strong>
                <span>Visit the website</span>
              </span>
              <svg
                className="intelligence-arrow"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 12 12 4M5 4h7v7" />
              </svg>
            </a>
            <ul className="intelligence-apps">
              {intelligenceApps.map(
                ({ name, href, description, ink, tint, icon }, index) => {
                  const tooltipId = `${panelId}-app-${index}`;
                  return (
                    <li
                      key={href}
                      onPointerEnter={(event) => {
                        if (event.pointerType === "mouse") setTooltip(index);
                      }}
                      onPointerLeave={(event) => {
                        if (
                          !event.currentTarget.querySelector(":focus-visible")
                        ) {
                          hideTooltip(index);
                        }
                      }}
                    >
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-describedby={tooltipId}
                        onClick={closeSwitcher}
                        onFocus={(event) => {
                          if (event.currentTarget.matches(":focus-visible")) {
                            setTooltip(index);
                          }
                        }}
                        onBlur={() => hideTooltip(index)}
                      >
                        <span
                          className="intelligence-app-icon"
                          style={{ color: ink, backgroundColor: tint }}
                          aria-hidden="true"
                        >
                          {icon}
                        </span>
                        <span>{name}</span>
                      </a>
                      <span
                        className="intelligence-app-tooltip"
                        id={tooltipId}
                        role="tooltip"
                        hidden={tooltip !== index}
                      >
                        <span>{description}</span>
                      </span>
                    </li>
                  );
                },
              )}
            </ul>
          </div>
        )}
      </nav>
    </div>
  );
}
