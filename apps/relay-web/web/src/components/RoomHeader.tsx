import type { ReactNode } from "react";
import { IntelligenceSwitcher } from "./IntelligenceSwitcher";
import { RoomMark } from "./RoomMark";

export function RoomHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="room-header">
      <div className="header">
        <RoomMark />
        <div className="title-wrap">
          <span className="room-brand">Paseo Rooms</span>
          <h1 title={title}>{title}</h1>
        </div>
        <div className="header-actions">
          {children}
          <IntelligenceSwitcher />
        </div>
      </div>
    </header>
  );
}
