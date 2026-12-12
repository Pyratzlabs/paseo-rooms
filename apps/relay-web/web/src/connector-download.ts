import { HANDOFF_ORIGIN } from "../../src/relay/connector-handoff.js";

declare const __ROOMS_CONNECTOR_SHA256__: string;

// Only the built, root-relative asset can produce a launch command. Never
// interpolate a room URL, invitation, participant name or relay into a shell.
function joinCommand(asset: string) {
  const file = /^\/assets\/(paseo-rooms-connector-[\w-]{8,64}\.cjs)$/.exec(
    asset,
  )?.[1];
  if (
    !file ||
    typeof __ROOMS_CONNECTOR_SHA256__ !== "string" ||
    !/^[0-9a-f]{64}$/.test(__ROOMS_CONNECTOR_SHA256__)
  )
    return null;

  // Use one shell argument and keep stdin attached for the interactive
  // connector. Execute only from a user-owned private directory, never
  // directly from Downloads. A verified download seeds the cache offline.
  const program = [
    'const fs=require("node:fs"), crypto=require("node:crypto");',
    'const home=fs.realpathSync(require("node:os").homedir()), name=process.argv[1];',
    'const root=home+"/.cache", dir=root+"/paseo-rooms", file=dir+"/"+name;',
    'const verified=data=>crypto.createHash("sha256").update(data).digest("hex")==="' +
      __ROOMS_CONNECTOR_SHA256__ +
      '";',
    "function read(path){",
    "const s=fs.lstatSync(path,{throwIfNoEntry:false});",
    "if(!s?.isFile()||s.size>4000000||fs.realpathSync(path)!==path)return;",
    "const data=fs.readFileSync(path); if(verified(data))return data;",
    "}",
    "async function start(){",
    'const [major,minor]=process.versions.node.split(".").map(Number);',
    'if(major<22||(major===22&&minor<16))throw Error("Install Node.js 22.16 or newer.");',
    "for(const path of [root,dir]){",
    "fs.mkdirSync(path,{recursive:true,mode:0o700});",
    "const s=fs.lstatSync(path);",
    'if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&(path===dir?0o077:0o022)))throw Error("Check cache permissions.");',
    "}",
    "const old=fs.lstatSync(file,{throwIfNoEntry:false});",
    'if(old&&(!old.isFile()||old.uid!==process.getuid()||old.nlink!==1||(old.mode&0o077)))throw Error("Unsafe cache file.");',
    "if(!read(file)){",
    // macOS may deny Terminal access to Downloads. It is an optional cache.
    'let data; try{data=read(home+"/Downloads/"+name)}catch{}',
    "if(!data){",
    'const response=await fetch("' +
      HANDOFF_ORIGIN +
      '/assets/"+name,{redirect:"error",signal:AbortSignal.timeout(30000)});',
    'if(response.status!==200)throw Error("Download failed.");',
    "data=Buffer.from(await response.arrayBuffer());",
    'if(!verified(data))throw Error("Connector verification failed.");',
    "}",
    'const tmp=file+"."+crypto.randomUUID();',
    'fs.writeFileSync(tmp,data,{flag:"wx",mode:0o600}); fs.renameSync(tmp,file);',
    "}",
    "process.argv[1]=file; require(file);",
    "}",
    'start().catch(e=>{console.error("Paseo Rooms:",e.message);process.exitCode=1});',
  ].join(" ");
  return "node -e '" + program + "' " + file + " --room";
}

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
    join: joinCommand(asset),
    manual: command + " --codex",
  };
}
