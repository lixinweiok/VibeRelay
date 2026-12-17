import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import QRCode from "qrcode";

import { deepseekRemoteDataPath } from "./paths.js";

/**
 * 生成配对二维码 PNG 图片。
 *
 * 终端字符二维码（qrcode-terminal）在 macOS 终端里正常，但在 Windows
 * 控制台下会因字体/代码页显示错乱导致无法扫描；图片二维码在任何平台
 * 都可直接用手机扫描，Windows 下由 启动relay.bat 自动打开。
 */
export async function writePairingQrImage(payload: string) {
  const filePath = deepseekRemoteDataPath("qr.png");
  await mkdir(dirname(filePath), { recursive: true });
  const buffer = await QRCode.toBuffer(payload, {
    errorCorrectionLevel: "H",
    margin: 2,
    type: "png",
    width: 480,
  });
  await writeFile(filePath, buffer);
  return filePath;
}