import Foundation
import Security
import CryptoKit
import Darwin

private func fail(_ message: String, status: OSStatus) -> Never {
    let detail = SecCopyErrorMessageString(status, nil) as String? ?? "erro desconhecido"
    fputs("\(message) (código \(status): \(detail)).\n", stderr)
    exit(1)
}

private func accountLockDirectory() -> URL {
    guard let account = getpwuid(getuid()), let home = account.pointee.pw_dir else {
        fputs("Não foi possível localizar o diretório do usuário.\n", stderr)
        exit(1)
    }
    return URL(fileURLWithPath: String(cString: home), isDirectory: true)
        .appendingPathComponent("Library/Application Support/Coala/CLIAuth", isDirectory: true)
}

private let service = "com.coalashakes.coala-one.cli-auth"
private let arguments = CommandLine.arguments
guard arguments.count == 3, ["read", "write", "replace"].contains(arguments[1]),
      !arguments[2].isEmpty else {
    fputs("Uso: coala-keychain.swift read|write|replace EMAIL\n", stderr)
    exit(2)
}

let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: arguments[2],
    kSecAttrSynchronizable as String: false,
]

let lockName = SHA256.hash(data: Data((service + "\n" + arguments[2]).utf8))
    .map { String(format: "%02x", $0) }.joined()
let lockDirectory = accountLockDirectory()
do {
    try FileManager.default.createDirectory(at: lockDirectory, withIntermediateDirectories: true,
                                          attributes: [.posixPermissions: 0o700])
} catch {
    fputs("Não foi possível preparar o diretório privado da sessão.\n", stderr)
    exit(1)
}
var directoryInfo = stat()
guard lstat(lockDirectory.path, &directoryInfo) == 0, directoryInfo.st_uid == getuid(),
      directoryInfo.st_mode & 0o077 == 0, directoryInfo.st_mode & S_IFMT == S_IFDIR else {
    fputs("O diretório da sessão precisa ser privado e pertencer ao usuário.\n", stderr)
    exit(1)
}
let lockPath = lockDirectory.appendingPathComponent("\(lockName).lock").path
let lockDescriptor = open(lockPath, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
var lockInfo = stat()
guard lockDescriptor >= 0, fstat(lockDescriptor, &lockInfo) == 0,
      lockInfo.st_uid == getuid(), lockInfo.st_mode & 0o077 == 0,
      lockInfo.st_mode & S_IFMT == S_IFREG, flock(lockDescriptor, LOCK_EX) == 0 else {
    fputs("Não foi possível proteger o acesso concorrente ao Chaves.\n", stderr)
    exit(1)
}
defer {
    flock(lockDescriptor, LOCK_UN)
    close(lockDescriptor)
}

private func readSession() -> Data {
    var search = query
    search[kSecReturnData as String] = true
    search[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(search as CFDictionary, &result)
    guard status == errSecSuccess else { fail("Falha ao ler o Chaves", status: status) }
    guard let token = result as? Data, !token.isEmpty else {
        fputs("Sessão vazia no Chaves.\n", stderr)
        exit(1)
    }
    return token
}

private func writeSession(_ token: Data) {
    let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: token] as CFDictionary)
    if status == errSecItemNotFound {
        var newItem = query
        newItem[kSecValueData as String] = token
        let addStatus = SecItemAdd(newItem as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            let retryStatus = SecItemUpdate(query as CFDictionary, [kSecValueData as String: token] as CFDictionary)
            guard retryStatus == errSecSuccess else { fail("Falha ao atualizar sessão no Chaves", status: retryStatus) }
        } else if addStatus != errSecSuccess {
            fail("Falha ao criar sessão no Chaves", status: addStatus)
        }
    } else if status != errSecSuccess {
        fail("Falha ao atualizar sessão no Chaves", status: status)
    }
}

if arguments[1] == "read" {
    FileHandle.standardOutput.write(readSession())
} else {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    if arguments[1] == "replace" {
        guard input.count <= 20_000,
              let data = try? JSONSerialization.jsonObject(with: input) as? [String: String], data.count == 2,
              let expected = data["expected"], let replacement = data["replacement"],
              !expected.isEmpty, expected.utf8.count <= 8192,
              !replacement.isEmpty, replacement.utf8.count <= 8192 else {
            fputs("Atualização de sessão inválida.\n", stderr)
            exit(2)
        }
        if readSession() == Data(expected.utf8) {
            writeSession(Data(replacement.utf8))
            print("updated")
        } else {
            print("changed")
        }
    } else {
        guard !input.isEmpty, input.count <= 8192 else {
            fputs("Sessão inválida.\n", stderr)
            exit(2)
        }
        writeSession(input)
    }
}
