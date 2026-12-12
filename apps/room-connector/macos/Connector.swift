import Foundation

// Inspect the raw spelling. No aliases, percent escapes, ports, credentials,
// query strings or fragments. The connector redeems this nonce only once.
func joinToken(_ url: URL) -> String? {
    let prefix = "paseorooms://join/"
    let raw = url.absoluteString
    guard raw.hasPrefix(prefix) else { return nil }
    let token = raw.dropFirst(prefix.count)
    guard token.utf8.count == 43, token.utf8.allSatisfy({ byte in
        switch byte {
        case 45, 48...57, 65...90, 95, 97...122: return true
        default: return false
        }
    }) else { return nil }
    return String(token)
}

struct NodeRuntime: Sendable {
    let executable: URL
    let environment: [String: String]

    // Finder launches do not inherit an interactive shell's PATH. Only use
    // known installation locations and never source shell initialization files.
    static func discover() -> NodeRuntime? {
        let files = FileManager.default
        let home = files.homeDirectoryForCurrentUser.path
        let brew = ["/opt/homebrew", "/usr/local"]
        var bins = brew.map { $0 + "/bin" } + [home + "/.local/bin"]
        for root in brew + [home + "/.nvm/versions"] {
            let nvm = root.hasPrefix(home + "/")
            let directory = root + (nvm ? "/node" : "/opt")
            let versions = (try? files.contentsOfDirectory(atPath: directory)) ?? []
            let names = versions.filter {
                $0.range(of: nvm ? #"^v[0-9]+\.[0-9]+\.[0-9]+$"# : #"^node@[0-9]+$"#,
                         options: .regularExpression) != nil
            }.sorted { $0.compare($1, options: .numeric) == .orderedDescending }
            bins += names.prefix(12).map { directory + "/" + $0 + "/bin" }
        }
        bins += [home + "/.volta/bin", home + "/.npm-global/bin", home + "/.claude/local",
                 "/Applications/Codex.app/Contents/Resources", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        bins = bins.filter { !$0.contains(":") && files.fileExists(atPath: $0) }
        for bin in bins where files.isExecutableFile(atPath: bin + "/node") {
            let runtime = NodeRuntime(
                executable: URL(fileURLWithPath: bin + "/node"),
                environment: [
                    "HOME": home, "USER": NSUserName(), "LANG": "en_US.UTF-8",
                    "TMPDIR": files.temporaryDirectory.path,
                    "PATH": ([bin] + bins.filter { $0 != bin }).joined(separator: ":")
                ])
            if runtime.supported() { return runtime }
        }
        return nil
    }

    private func process() -> Process {
        let process = Process()
        process.executableURL = executable
        process.environment = environment
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        return process
    }

    private func supported() -> Bool {
        let probe = process()
        probe.standardInput = FileHandle.nullDevice
        probe.arguments = ["-e", """
            const [major, minor] = process.versions.node.split('.').map(Number)
            process.exit(major > 22 || (major === 22 && minor >= 16) ? 0 : 1)
            """]
        let done = DispatchSemaphore(value: 0)
        probe.terminationHandler = { _ in done.signal() }
        do { try probe.run() } catch { return false }
        guard done.wait(timeout: .now() + 2) == .success else {
            if probe.isRunning { probe.terminate() }
            return false
        }
        return probe.terminationReason == .exit && probe.terminationStatus == 0
    }

    func connector(script: URL, token: String) throws -> Process {
        // The entire payload is 44 bytes. Seal the pipe before spawning so
        // no token is ever visible in argv, the environment or a file.
        let input = Pipe()
        try input.fileHandleForWriting.write(contentsOf: Data((token + "\n").utf8))
        try input.fileHandleForWriting.close()
        let worker = process()
        worker.arguments = [script.path, "--join"]
        worker.standardInput = input.fileHandleForReading
        return worker
    }
}
