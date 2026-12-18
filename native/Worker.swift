import Foundation

let isPersonalApp = Bundle.main.bundleIdentifier == "io.github.aninstein.openskydive.personal"
    && !CommandLine.arguments.contains("--service")

func startWorker() throws -> Process {
    guard let resources = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
    let process = Process()
    process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
    process.arguments = ["--no-warnings", resources.appendingPathComponent("worker.mjs").path]
    process.environment = ProcessInfo.processInfo.environment.filter {
        ["HOME","USER","PATH","LANG","TMPDIR","LC_ALL","TZ","KRB5CCNAME","KRB5_CONFIG"].contains($0.key)
    }
    let input = Pipe(), output = Pipe()
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    guard dup2(output.fileHandleForReading.fileDescriptor, STDIN_FILENO) >= 0,
          dup2(input.fileHandleForWriting.fileDescriptor, STDOUT_FILENO) >= 0
    else { process.terminate(); throw CocoaError(.fileWriteUnknown) }
    return process
}
