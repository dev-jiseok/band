/** Parse one byte range for browser PDF previews and media seeking. */
export function fileRange(value: string, size: number) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!m || (!m[1] && !m[2]) || !Number.isSafeInteger(size) || size < 1)
    return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end || start >= size) return null;
  return { offset: start, length: end - start + 1 };
}

export function safeFilename(value: string) {
  // Count code points, not UTF-16 units. Cutting a surrogate pair breaks
  // encodeURIComponent when a Korean filename also includes emoji.
  return Array.from(
    value
      .normalize("NFC")
      .replace(/[\ud800-\udfff]/gu, "")
      .replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
      .trim(),
  )
    .slice(-160)
    .join("");
}

export function disposition(name: string, download: boolean) {
  const encoded = encodeURIComponent(safeFilename(name)).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return (download ? "attachment" : "inline") + "; filename*=UTF-8''" + encoded;
}

async function bytes(file: Blob, at: number, length: number) {
  return new Uint8Array(await file.slice(at, at + length).arrayBuffer());
}

const pngHeader = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
];

function startsWith(b: Uint8Array, ...expected: number[]) {
  return expected.every((v, i) => b[i] === v);
}

/** Verify an allowed extension against its payload before storing it. */
export async function mediaType(file: Blob, name: string, sound: boolean) {
  let b = await bytes(file, 0, 16);
  if (!sound) {
    if (/\.pdf$/i.test(name) && startsWith(b, 37, 80, 68, 70, 45)) {
      const tail = await bytes(file, Math.max(0, file.size - 1024), 1024);
      return new TextDecoder().decode(tail).includes("%%EOF")
        ? "application/pdf"
        : "";
    }
    if (/\.png$/i.test(name) && startsWith(b, ...pngHeader) && file.size > 32)
      return "image/png";
    if (
      /\.jpe?g$/i.test(name) &&
      startsWith(b, 255, 216, 255) &&
      file.size > 16
    )
      return "image/jpeg";
    return "";
  }

  // ID3 is metadata, not proof of an MP3. Skip the declared tag before
  // distinguishing MPEG Layer III frames from ADTS AAC frames.
  if (startsWith(b, 73, 68, 51)) {
    if (
      b.length < 10 ||
      b[3] < 2 ||
      b[3] > 4 ||
      b.subarray(6, 10).some((v) => v > 127)
    )
      return "";
    const tagLength = b.subarray(6, 10).reduce((n, v) => n * 128 + v, 0);
    const footer = b[3] === 4 && b[5] & 16 ? 10 : 0;
    b = await bytes(file, 10 + tagLength + footer, 16);
  }
  if (b.length < 7 || b[0] !== 255) return "";
  if (
    /\.mp3$/i.test(name) &&
    (b[1] & 0xe6) === 0xe2 &&
    (b[1] & 0x18) !== 8 &&
    (b[2] & 0xf0) !== 0xf0 &&
    (b[2] & 12) !== 12
  )
    return "audio/mpeg";
  if (
    /\.aac$/i.test(name) &&
    (b[1] & 0xf6) === 0xf0 &&
    ((b[2] >> 2) & 15) <= 12
  )
    return "audio/aac";
  return "";
}
