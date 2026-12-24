/** The origins a model file itself carries: its download record and its STEP header. */
import * as fs from "node:fs/promises";
import { originRecordPath, parseOriginRecord, stepHeaderOrigin } from "./partOrigins";
import type { PartOrigin } from "./protocol";

export async function modelOrigins(modelPath: string): Promise<PartOrigin[]> {
  const record = await fs.readFile(originRecordPath(modelPath), "utf8").then(parseOriginRecord, () => []);
  if (!/\.(step|stp)$/i.test(modelPath)) return record;
  let head = "";
  try {
    const handle = await fs.open(modelPath, "r");
    try {
      const buffer = Buffer.alloc(20000);
      head = buffer.toString("latin1", 0, (await handle.read(buffer, 0, buffer.length, 0)).bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return record;
  }
  const header = stepHeaderOrigin(head);
  return header ? [...record, header] : record;
}
