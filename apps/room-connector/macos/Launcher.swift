import AppKit

@main
@MainActor
final class Launcher: NSObject, NSApplicationDelegate {
    private var workers = [UUID: Process]()
    private var opening = 0
    private var receivedLink = false
    private var quitting = false
    private var statusItem: NSStatusItem?
    private let instructions = "In your room, choose Bring my agent, then ChatGPT or Claude. Choose Open Agent controls if shown."

    static func main() {
        let app = NSApplication.shared
        let launcher = Launcher()
        app.delegate = launcher
        withExtendedLifetime(launcher) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status.button?.image = NSImage(systemSymbolName: "bubble.left.and.bubble.right",
                                       accessibilityDescription: "Paseo Rooms")
        status.button?.toolTip = "Paseo Rooms"
        let menu = NSMenu()
        menu.addItem(withTitle: "Paseo Rooms", action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Disconnect All and Quit", action: #selector(NSApplication.terminate(_:)),
                     keyEquivalent: "q")
        status.menu = menu
        statusItem = status
        // A URL launch normally delivers the open event before didFinish.
        if !receivedLink {
            Task {
                let ready = await Task.detached { NodeRuntime.discover() != nil }.value
                guard !receivedLink, !quitting else { return }
                if ready { notice("Paseo Rooms is ready", instructions) }
                else { missingNode() }
                finishIfIdle()
            }
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard !quitting else { return }
        receivedLink = true
        for url in urls {
            guard let token = joinToken(url) else {
                notice("This link couldn’t be opened", instructions)
                break
            }
            guard opening + workers.count < 8 else {
                notice("Too many connections", "Disconnect an agent in Agent controls and try again.")
                break
            }
            opening += 1
            Task {
                defer {
                    opening -= 1
                    finishIfIdle()
                }
                let runtime = await Task.detached { NodeRuntime.discover() }.value
                guard !quitting else { return }
                guard let runtime else {
                    missingNode()
                    return
                }
                guard let script = Bundle.main.url(forResource: "paseo-rooms-connector",
                                                   withExtension: "cjs") else {
                    notice("The connector is missing", "Download Paseo Rooms again from your room.")
                    return
                }
                do {
                    let id = UUID()
                    let worker = try runtime.connector(script: script, token: token)
                    worker.terminationHandler = { child in
                        let failed = child.terminationReason != .exit || child.terminationStatus != 0
                        DispatchQueue.main.async {
                            self.workers.removeValue(forKey: id)
                            if failed && !self.quitting {
                                self.notice("The room connection ended", self.instructions)
                            }
                            self.finishIfIdle()
                        }
                    }
                    try worker.run()
                    workers[id] = worker
                } catch {
                    notice("Couldn’t start the connector", instructions)
                }
            }
        }
        finishIfIdle()
    }

    private func missingNode() {
        notice("Node.js is required", "Install Node.js 22.16 or later from nodejs.org and try again.")
    }

    private func notice(_ title: String, _ details: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = details
        alert.alertStyle = .informational
        if #available(macOS 14, *) { NSApp.activate() }
        else { NSApp.activate(ignoringOtherApps: true) }
        alert.runModal()
    }

    private func finishIfIdle() {
        guard !quitting, opening == 0, workers.isEmpty else { return }
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        for worker in workers.values where worker.isRunning {
            worker.terminate()
        }
    }
}
