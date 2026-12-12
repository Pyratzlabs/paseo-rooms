import Foundation

// Exercises the handoff with synthetic data. Never load the real connector
// or register the application as a URL handler during packaging.
@main
struct LauncherTests {
    static func main() throws {
        let token = String(repeating: "A", count: 40) + "0-_"
        let base = "paseorooms://join/"
        let valid = base + token
        precondition(joinToken(URL(string: valid)!) == token)
        let short = String(valid.dropLast())
        let invalidLinks: [String] = [
            base, valid + "b", valid + "/", short, valid + "#",
            valid + "?redirect=yes", base + "%41" + String(token.dropFirst()), base + "../" + token,
            short + "+", short + ".", base + "/" + token,
            "https://join/" + token, "paseorooms://join:42/" + token,
            "paseorooms://user@join/" + token, "paseorooms://JOIN/" + token
        ]
        for invalid in invalidLinks {
            precondition(URL(string: invalid).flatMap(joinToken) == nil)
        }

        // CI may install Node outside the directories used by Finder.
        let node = URL(fileURLWithPath: CommandLine.arguments[1])
        let runtime = NodeRuntime.discover() ?? NodeRuntime(executable: node, environment: [:])
        let script = URL(fileURLWithPath: CommandLine.arguments[2])
            .appendingPathComponent("Synthetic connector.cjs")
        try #"""
            const assert = require('node:assert/strict')
            const marker = 'A'.repeat(40) + '0-_'
            assert.deepEqual(process.argv.slice(1), [__filename, '--join'])
            assert(!JSON.stringify(process.env).includes(marker))
            assert.equal(require('node:fs').readFileSync(0, 'utf8'), marker + '\n')
            """#.write(to: script, atomically: true, encoding: .utf8)
        let child = try runtime.connector(script: script, token: token)
        try child.run()
        child.waitUntilExit()
        precondition(child.terminationStatus == 0)
        print("URL validation and stdin handoff passed")
    }
}
