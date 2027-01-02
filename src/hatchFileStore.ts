/** Reads the `.PAT` file of a drawing sheet, one reading for the MCP tool and the form. */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { MAX_PAT_BYTES } from "./hatchFile";

/** The file's text. A relative path starts at the model's folder. */
export async function readHatchFile(modelPath: string, file: string): Promise<string> {
  const full = path.resolve(path.dirname(modelPath), file);
  if (path.extname(full).toLowerCase() !== ".pat") throw new Error(`Hatch patterns are read from a .pat file — "${path.basename(full)}" is not one.`);
  const stat = await fs.stat(full).catch(() => undefined);
  if (!stat?.isFile()) throw new Error(`The hatch pattern file "${full}" was not found.`);
  if (stat.size > MAX_PAT_BYTES) throw new Error(`"${path.basename(full)}" is larger than ${MAX_PAT_BYTES / 1_000_000} MB, too large for a hatch pattern file.`);
  return fs.readFile(full, "utf8");
}
