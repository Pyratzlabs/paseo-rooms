import type { ReactNode } from "react";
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
  return (
    <header className="room-header">
      <div
        className={description ? "header header-with-description" : "header"}
      >
        <RoomMark />
        <div className="title-wrap">
          <span className="room-brand">Paseo Rooms</span>
          <h1 title={title}>{title}</h1>
        </div>
        {description && <p className="room-description">{description}</p>}
        <div className="header-actions">
          {children}
          <IntelligenceSwitcher />
        </div>
      </div>
      {notice}
    </header>
  );
}
