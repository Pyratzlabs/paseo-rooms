import { useId } from "react";
import { intelligenceApps, INTELLIGENCE_HOME } from "./intelligence-apps";
import { IntelligenceMark } from "./RoomMark";

const destinations = [
  {
    name: "Pyratz Intelligence",
    href: INTELLIGENCE_HOME,
    description: "Explore the Pyratz Intelligence suite.",
    icon: <IntelligenceMark />,
  },
  ...intelligenceApps.filter(({ name }) => name !== "Paseo Rooms"),
];

export function IntelligenceSwitcher() {
  const id = useId();
  return (
    <nav
      className="intelligence-switcher"
      aria-label="Pyratz Intelligence apps"
    >
      {destinations.map(({ name, href, description, icon }, index) => (
        <a
          key={href}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={name}
          aria-describedby={`${id}-${index}`}
        >
          <span className="intelligence-app-icon">{icon}</span>
          <span className="intelligence-app-tooltip" role="tooltip">
            <strong>{name}</strong>
            <span id={`${id}-${index}`}>{description}</span>
          </span>
        </a>
      ))}
    </nav>
  );
}
