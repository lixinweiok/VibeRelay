/**
 * 单文件可执行 payload 的极简归档格式（构建期打包 / 运行期自解压共用）。
 *
 * 设计目标：
 * - 零依赖：只用 node:zlib，避免引入 tar 之类的运行时依赖
 * - 保序 + 保权限：原生 .node 与 frpc 需要 0755
 *
 * 布局（gzip 之前）：
 *   magic       8B   "VRPAY\0\1"
 *   fileCount   4B   uint32 BE
 *   entries:
 *     nameLen   2B   uint16 BE
 *     name      nameLen B  UTF-8，使用 "/" 分隔，禁止绝对路径与 ".."
 *     mode      2B   uint16 BE，完整权限位（如 0o755）
 *     dataLen   4B   uint32 BE
 *     data      dataLen B
 */

const MAGIC = Buffer.from([0x56, 0x52, 0x50, 0x41, 0x59, 0x00, 0x01]); // "VRPAY\0\1"

/**
 * @param {Array<{ name: string, data: Buffer | Uint8Array, mode?: number }>} files
 * @returns {Buffer} 未压缩的归档内容
 */
export function encodePayload(files) {
  const chunks = [MAGIC, u32(files.length)];
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    const mode = (file.mode ?? 0o644) & 0o777;
    chunks.push(u16(name.length), name, u16(mode), u32(data.length), data);
  }
  return Buffer.concat(chunks);
}

/**
 * @param {Buffer | Uint8Array} archive 未压缩的归档内容
 * @returns {Array<{ name: string, mode: number, data: Buffer }>}
 */
export function decodePayload(archive) {
  const buffer = Buffer.isBuffer(archive) ? archive : Buffer.from(archive);
  if (buffer.length < 12 || !buffer.subarray(0, 7).equals(MAGIC)) {
    throw new Error("relay payload 归档头无效");
  }

  let offset = 7;
  const fileCount = buffer.readUInt32BE(offset);
  offset += 4;
  const files = [];

  for (let index = 0; index < fileCount; index += 1) {
    const nameLength = buffer.readUInt16BE(offset);
    offset += 2;
    const name = buffer.toString("utf8", offset, offset + nameLength);
    offset += nameLength;
    const mode = buffer.readUInt16BE(offset) & 0o777;
    offset += 2;
    const dataLength = buffer.readUInt32BE(offset);
    offset += 4;
    const data = buffer.subarray(offset, offset + dataLength);
    offset += dataLength;

    assertSafeRelativePath(name);
    files.push({ name, mode, data });
  }

  return files;
}

function u16(value) {
  const buffer = Buffer.allocUnsafe(2);
  buffer.writeUInt16BE(value);
  return buffer;
}

function u32(value) {
  const buffer = Buffer.allocUnsafe(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

/**
 * 拒绝绝对路径与 ".." 段，避免自解压时被 payload 写到目标目录之外。
 * @param {string} name
 */
export function assertSafeRelativePath(name) {
  if (!name || name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) {
    throw new Error(`relay payload 含非法路径: ${name}`);
  }
  if (name.split(/[\\/]+/).some((segment) => segment === "..")) {
    throw new Error(`relay payload 含越界路径: ${name}`);
  }
}
