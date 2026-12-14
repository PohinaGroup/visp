import Foundation

extension Data {
    func chunk(_ size: Int) -> [Data] {
        if count < size {
            return [self]
        }
        let length = count
        var chunks: [Data] = []
        chunks.reserveCapacity((length + size - 1) / size)
        let base = startIndex
        var offset = 0
        repeat {
            let thisChunkSize = ((length - offset) > size) ? size : (length - offset)
            chunks.append(self[base + offset ..< base + offset + thisChunkSize])
            offset += thisChunkSize
        } while offset < length
        return chunks
    }
}
