const paths = {
  more: "M5 12h.01M12 12h.01M19 12h.01",
  copy: "M9 10a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2zM15 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h1",
  saveContext: "M12 3v12m-5-5 5 5 5-5M4 20h16",
  pause: "M6 4h3v16H6zM15 4h3v16h-3z",
  resume: "M6 4l13 8-13 8z",
  removeAgent:
    "M3 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1M9.5 10a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7ZM16 11h6",
  done: "M4 12l5 5L20 6",
  menu: "M3 5h18M3 12h18M3 19h18",
  close: "M5 5l14 14M19 5 5 19",
  chevron: "m15 6-6 6 6 6",
  people:
    "M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M9 10a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Zm7-7a3.5 3.5 0 0 1 0 7m2 4a5 5 0 0 1 4 5v1",
  agents:
    "M12 7V3H9m-6 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zm5 3v2m8-2v2M1 13h2m18 0h2",
  add: "M12 4v16M4 12h16",
  history: "M3 4v6h6M3 10a9 9 0 1 1 1 7m8-10v5l3 2",
  alerts:
    "M5 10a7 7 0 0 1 14 0c0 3 1 5 2 7H3c1-2 2-4 2-7zm5 10a2.5 2.5 0 0 0 4 0",
  leave: "M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m5-14 5 5-5 5m5-5H9",
};

export function NavigationIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="navigation-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
