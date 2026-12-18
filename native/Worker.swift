import Foundation

#if SKY_DESKTOP
let personalBundle = "io.github.aninstein.openskydive.desktop"
let personalFolder = "OpenSkydive/Desktop"
#else
let personalBundle = "io.github.aninstein.openskydive.personal"
let personalFolder = "OpenSkydive/Personal"
#endif
let appDisplayName = Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String ?? "OpenSkydive"
let isPersonalApp = Bundle.main.bundleIdentifier == personalBundle
    && !CommandLine.arguments.contains("--service")

func startWorker() throws -> Process {
    guard let resources = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
    let process = Process()
    process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
    process.arguments = ["--no-warnings", resources.appendingPathComponent("worker.mjs").path]
    process.environment = ProcessInfo.processInfo.environment.filter {
        ["HOME","USER","PATH","LANG","TMPDIR","LC_ALL","TZ","KRB5CCNAME","KRB5_CONFIG","OPENSKYDIVE_NO_LOG"].contains($0.key)
    }
    #if SKY_DESKTOP
    configureDesktopWorker(process)
    #endif
    let input = Pipe(), output = Pipe()
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    guard dup2(output.fileHandleForReading.fileDescriptor, STDIN_FILENO) >= 0,
          dup2(input.fileHandleForWriting.fileDescriptor, STDOUT_FILENO) >= 0
    else { process.terminate(); throw CocoaError(.fileWriteUnknown) }
    return process
}
