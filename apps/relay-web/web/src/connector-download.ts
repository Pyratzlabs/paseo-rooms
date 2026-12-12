// Safari numbers duplicate downloads. Keep Vite’s content hash so the
// original file and any numbered copies all contain the same connector.
export function connectorDownload(asset: string) {
  const path = asset.split(/[?#]/, 1)[0];
  const versioned = /(?:^|\/)(paseo-rooms-connector-[\w-]+\.cjs)$/.exec(path);
  // The dev server serves unversioned assets. Use a fresh name for that page
  // instead of pointing any command at a previous unversioned download.
  const filename =
    versioned?.[1] ?? `paseo-rooms-connector-${crypto.randomUUID()}.cjs`;
  const command = `node ~/Downloads/${filename}`;
  return {
    filename,
    command,
    join: command + " --join",
    manual: command + " --codex",
  };
}
