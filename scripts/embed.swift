import Foundation
import NaturalLanguage

// Local JSON lines over a private pipe. No desktop, network or files.
struct Batch: Decodable {
  let language: String
  let texts: [String]
}

func normalize(_ vector: [Double], weight: Double = 1) -> [Float] {
  let norm = max(1e-12, sqrt(vector.reduce(0) { $0 + $1 * $1 }))
  return vector.map { Float(weight * $0 / norm) }
}

// Joint sentence and mean word embedding. Short control names often carry
// more information in the nouns than the surrounding request phrasing.
func wordMean(_ model: NLEmbedding, _ text: String, _ language: NLLanguage) -> [Float] {
  let tokenizer = NLTokenizer(unit: .word)
  tokenizer.setLanguage(language)
  tokenizer.string = text
  var sum = [Double](repeating: 0, count: model.dimension)
  tokenizer.enumerateTokens(in: text.startIndex..<text.endIndex) { range, _ in
    let word = text[range].lowercased()
    if let v = model.vector(for: word) {
      for i in sum.indices { sum[i] += v[i] }
    }
    return true
  }
  return normalize(sum)
}

var models: [String: NLEmbedding] = [:]
var words: [String: NLEmbedding] = [:]
while let line = readLine() {
  autoreleasepool {
    guard line.utf8.count < 65536,
      let input = try? JSONDecoder().decode(Batch.self, from: Data(line.utf8)),
      ["zh-Hans", "en"].contains(input.language), input.texts.count <= 64,
      input.texts.allSatisfy({ $0.utf8.count <= 1024 }),
      let model = models[input.language]
        ?? NLEmbedding.sentenceEmbedding(for: NLLanguage(rawValue: input.language))
    else {
      FileHandle.standardOutput.write(Data("{}\n".utf8))
      return
    }
    models[input.language] = model
    let lang = NLLanguage(rawValue: input.language)
    let word = words[input.language] ?? NLEmbedding.wordEmbedding(for: lang)
    words[input.language] = word
    let vectors = input.texts.map { text -> String in
      guard let v = model.vector(for: text), v.count == model.dimension else { return "" }
      let combined = normalize(v) + (word.map { wordMean($0, text, lang) } ?? [])
      return combined.withUnsafeBytes { Data($0).base64EncodedString() }
    }
    let result: [String: Any] = [
      "revision": model.revision, "words": word?.revision ?? 0,
      "dimension": model.dimension + (word?.dimension ?? 0), "vectors": vectors,
    ]
    var data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{}".utf8)
    data.append(10)
    FileHandle.standardOutput.write(data)
  }
}
