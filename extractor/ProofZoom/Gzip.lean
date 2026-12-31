import Lean

namespace ProofZoom.Gzip

/--
Deterministic, dependency-free gzip encoder (RFC 1952 + RFC 1951).
- Fixed Huffman codes inside a single final DEFLATE block.
- Greedy LZ77 with a bounded deterministic hash chain.
- Fixed gzip header with MTIME = 0, XFL = 0, OS = Unix (3), so repeated runs
  over identical bytes emit byte-identical output.
-/

private def crcTable : Array UInt32 := Id.run do
  let mut table : Array UInt32 := Array.mkEmpty 256
  for n in [:256] do
    let mut c : UInt32 := UInt32.ofNat n
    for _ in [:8] do
      if (c &&& 1) == 1 then
        c := (0xEDB88320 : UInt32) ^^^ (c >>> 1)
      else
        c := c >>> 1
    table := table.push c
  return table

private def crc32 (bytes : ByteArray) : UInt32 := Id.run do
  let data := bytes.data
  let mut crc : UInt32 := 0xFFFFFFFF
  for i in [:data.size] do
    let b := data[i]!
    let idx := ((crc ^^^ b.toUInt32) &&& 0xFF).toNat
    crc := crcTable[idx]! ^^^ (crc >>> 8)
  return crc ^^^ 0xFFFFFFFF

private structure BitWriter where
  out   : ByteArray := ByteArray.empty
  buf   : UInt32 := 0
  count : Nat := 0
  deriving Inhabited

private def BitWriter.writeBit (w : BitWriter) (bit : Bool) : BitWriter :=
  let buf := if bit then w.buf ||| (1 <<< w.count.toUInt32) else w.buf
  let count := w.count + 1
  if count == 8 then
    { out := w.out.push buf.toUInt8, buf := 0, count := 0 }
  else
    { w with buf := buf, count := count }

private def BitWriter.writeBits (w : BitWriter) (value : UInt32) (n : Nat) : BitWriter := Id.run do
  let mut w := w
  for i in [:n] do
    let bit := ((value >>> i.toUInt32) &&& 1) == 1
    w := w.writeBit bit
  return w

private def reverseBits (value : UInt32) (n : Nat) : UInt32 := Id.run do
  let mut r : UInt32 := 0
  for i in [:n] do
    let bit := (value >>> i.toUInt32) &&& 1
    r := (r <<< 1) ||| bit
  return r

/-- Write an MSB-first Huffman code into the LSB-first DEFLATE bit stream. -/
private def writeHuffman (w : BitWriter) (code : UInt32) (len : Nat) : BitWriter :=
  w.writeBits (reverseBits code len) len

private def fixedLitCode (sym : Nat) : UInt32 × Nat :=
  if sym <= 143 then
    ((0x30 + sym).toUInt32, 8)
  else if sym <= 255 then
    ((0x190 + sym - 144).toUInt32, 9)
  else if sym <= 279 then
    ((sym - 256).toUInt32, 7)
  else
    ((0xC0 + sym - 280).toUInt32, 8)

private def writeSymbol (w : BitWriter) (sym : Nat) : BitWriter :=
  let (code, len) := fixedLitCode sym
  writeHuffman w code len

private def lengthBases : Array Nat := #[
  3, 4, 5, 6, 7, 8, 9, 10,
  11, 13, 15, 17,
  19, 23, 27, 31,
  35, 43, 51, 59,
  67, 83, 99, 115,
  131, 163, 195, 227,
  258
]

private def lengthExtras : Array Nat := #[
  0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1,
  2, 2, 2, 2,
  3, 3, 3, 3,
  4, 4, 4, 4,
  5, 5, 5, 5,
  0
]

private def distanceBases : Array Nat := #[
  1, 2, 3, 4, 5, 7, 9, 13,
  17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073,
  4097, 6145, 8193, 12289, 16385, 24577
]

private def distanceExtras : Array Nat := #[
  0, 0, 0, 0, 1, 1, 2, 2,
  3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10,
  11, 11, 12, 12, 13, 13
]

private def lengthCodeFor (length : Nat) : Nat × Nat × Nat := Id.run do
  -- Search from the longest code down; code = 257 + index.
  let mut codeIdx := 28
  while codeIdx > 0 && length < lengthBases[codeIdx]! do
    codeIdx := codeIdx - 1
  let base := lengthBases[codeIdx]!
  let extraBits := lengthExtras[codeIdx]!
  return (257 + codeIdx, extraBits, length - base)

private def distanceCodeFor (dist : Nat) : Nat × Nat × Nat := Id.run do
  let mut codeIdx := 29
  while codeIdx > 0 && dist < distanceBases[codeIdx]! do
    codeIdx := codeIdx - 1
  let base := distanceBases[codeIdx]!
  let extraBits := distanceExtras[codeIdx]!
  return (codeIdx, extraBits, dist - base)

private def writeMatch (w : BitWriter) (length dist : Nat) : BitWriter :=
  let (lenCode, lenExtraBits, lenExtra) := lengthCodeFor length
  let w := writeSymbol w lenCode
  let w := if lenExtraBits > 0 then w.writeBits lenExtra.toUInt32 lenExtraBits else w
  let (distCode, distExtraBits, distExtra) := distanceCodeFor dist
  -- Distance codes use a fixed 5-bit code, MSB-first like other Huffman codes.
  let w := writeHuffman w distCode.toUInt32 5
  if distExtraBits > 0 then w.writeBits distExtra.toUInt32 distExtraBits else w

private def maxMatch : Nat := 258
private def windowSize : Nat := 32768
private def minMatch : Nat := 3
private def maxChain : Nat := 32
private def hashSize : Nat := 32768
private def hashMask : Nat := 32767

private def hashAt (data : Array UInt8) (pos : Nat) : Nat :=
  let b0 := (data[pos]!).toNat
  let b1 := (data[pos + 1]!).toNat
  let b2 := (data[pos + 2]!).toNat
  (((b0 * 251 + b1) * 251 + b2) &&& hashMask)

private def deflateFixed (bytes : ByteArray) : ByteArray := Id.run do
  let data := bytes.data
  let n := data.size
  let mut w : BitWriter := {}
  -- BFINAL = 1, BTYPE = 01 (fixed Huffman), written LSB-first.
  w := w.writeBits 1 1
  w := w.writeBits 1 2

  let mut head : Array Nat := Array.replicate hashSize 0
  let mut prev : Array Nat := Array.replicate n 0
  let mut pos : Nat := 0

  while pos < n do
    let mut bestLen := 0
    let mut bestDist := 0
    if pos + 2 < n then
      let h0 := hashAt data pos
      let mut candPlus := head[h0]!
      let mut steps := 0
      while candPlus != 0 && steps < maxChain do
        let cand := candPlus - 1
        if cand < pos && pos - cand <= windowSize then
          let limit := Nat.min maxMatch (n - pos)
          let mut len := 0
          while len < limit && data[cand + len]! == data[pos + len]! do
            len := len + 1
          if len > bestLen then
            bestLen := len
            bestDist := pos - cand
            if bestLen == maxMatch then
              break
        candPlus := prev[cand]!
        steps := steps + 1

    if bestLen >= minMatch then
      w := writeMatch w bestLen bestDist
      -- Insert every skipped position into the hash chain deterministically.
      for off in [:bestLen] do
        let p := pos + off
        if p + 2 < n then
          let h := hashAt data p
          prev := prev.modify p (fun _ => head[h]!)
          head := head.modify h (fun _ => p + 1)
      pos := pos + bestLen
    else
      w := writeSymbol w (data[pos]!).toNat
      if pos + 2 < n then
        let h := hashAt data pos
        prev := prev.modify pos (fun _ => head[h]!)
        head := head.modify h (fun _ => pos + 1)
      pos := pos + 1

  -- End-of-block symbol 256 has fixed 7-bit code 0000000.
  w := writeSymbol w 256

  let mut out := w.out
  let mut buf := w.buf
  let mut count := w.count
  if count > 0 then
    out := out.push buf.toUInt8
    buf := 0
    count := 0
  return out

private def pushU32LE (out : ByteArray) (v : UInt32) : ByteArray :=
  let out := out.push ((v &&& 0xFF).toUInt8)
  let out := out.push (((v >>> 8) &&& 0xFF).toUInt8)
  let out := out.push (((v >>> 16) &&& 0xFF).toUInt8)
  out.push (((v >>> 24) &&& 0xFF).toUInt8)

/-- Deterministic gzip of arbitrary bytes. -/
def gzip (bytes : ByteArray) : ByteArray := Id.run do
  let mut out := ByteArray.empty
  -- gzip header: ID1 ID2 CM FLG MTIME(4)=0 XFL=0 OS=3 (Unix)
  for b in [0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03] do
    out := out.push (UInt8.ofNat b)
  out := out ++ deflateFixed bytes
  out := pushU32LE out (crc32 bytes)
  out := pushU32LE out (bytes.size.toUInt32)
  return out

/-- Deterministic gzip of a UTF-8 string. -/
def gzipText (text : String) : ByteArray :=
  gzip text.toUTF8

end ProofZoom.Gzip
