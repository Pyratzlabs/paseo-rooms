import { useId, type ReactNode } from "react";
import { IntelligenceSwitcher } from "./IntelligenceSwitcher";
import { RoomMark } from "./RoomMark";

export function RoomHeader({
  title,
  description,
  children,
  notice,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  notice?: ReactNode;
}) {
  const detailsId = useId();
  return (
    <header className="room-header">
      <div
        className={description ? "header header-with-description" : "header"}
      >
        <RoomMark />
        <div className="title-wrap">
          <span className="room-brand">Paseo Rooms</span>
          <h1 title={title}>
            {children ? (
              <button
                type="button"
                className="room-details-trigger"
                popoverTarget={detailsId}
                aria-label={`Room details for ${title}`}
              >
                <span>{title}</span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <path
                    d="m4 6 4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                </svg>
              </button>
            ) : (
              title
            )}
          </h1>
        </div>
        {description && <p className="room-description">{description}</p>}
        <div className="header-actions">
          {children}
          <IntelligenceSwitcher />
        </div>
      </div>
      {children && (
        <section
          className="room-details"
          id={detailsId}
          popover="auto"
          aria-label="Room details"
        >
          <button
            type="button"
            aria-label="Close room details"
            popoverTarget={detailsId}
            popoverTargetAction="hide"
          >
            ×
          </button>
          <strong>{title}</strong>
          {description && <p>{description}</p>}
        </section>
      )}
      {notice}
    </header>
  );
}
