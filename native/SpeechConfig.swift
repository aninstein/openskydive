import Foundation

// Shared only by CLI, MCP and their native helpers. Never serialize this into UI state.
struct SpeechConfig {
    static let shared = SpeechConfig(directory:URL.applicationSupportDirectory.appendingPathComponent("OpenSkydive"))
    let directory:URL
    var file:URL {directory.appendingPathComponent("voice-credentials.json")}
    private let invalid = Failure("无法读取本机语音配置，请检查文件格式及权限。")
    private let writeError = Failure("无法更新本机语音配置，请检查目录权限。")

    static func validate(_ key:String) throws {
        guard (1...4096).contains(key.utf8.count),key.utf8.allSatisfy({ (33...126).contains($0) })
        else {throw Failure("请核对 API Key，不能有空格或换行。")}
    }

    private func read() throws -> [String:String] {
        let fd = open(file.path,O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else {
            if errno == ENOENT {return [:]}
            throw invalid
        }
        let handle = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer {try? handle.close()}
        var info = stat()
        guard fstat(fd,&info)==0,info.st_mode & S_IFMT == S_IFREG,info.st_uid == getuid(),
              info.st_size <= 65536,let data = try? handle.readToEnd(),
              let values = try? JSONDecoder().decode([String:String].self,from:data)
        else {throw invalid}
        return values
    }

    func key(_ provider:String) throws -> String? {
        guard let value = try read()[provider] else {return nil}
        try Self.validate(value)
        return value
    }

    func set(_ key:String?,for provider:String) throws {
        if let key {try Self.validate(key)}
        do {
            try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,
                                                    attributes:[.posixPermissions:0o700])
        } catch {throw writeError}
        // Serialize read-modify-write across settings processes. Readers see either complete version.
        let lock = open(directory.path,O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_EXLOCK | O_NONBLOCK)
        guard lock >= 0 else {throw writeError}
        defer {close(lock)}
        var values = try read()
        values[provider] = key
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted,.sortedKeys,.withoutEscapingSlashes]
        let data = try encoder.encode(values)
        let temp = directory.appendingPathComponent(".voice-credentials."+UUID().uuidString)
        let fd = open(temp.path,O_WRONLY | O_CREAT | O_EXCL,0o600)
        guard fd >= 0 else {throw writeError}
        let handle = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer {unlink(temp.path)}
        do {
            try handle.write(contentsOf:data)
            try handle.close()
        } catch {throw writeError}
        guard rename(temp.path,file.path)==0 else {throw writeError}
    }
}
