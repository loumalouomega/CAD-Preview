import { describe, expect, it } from "vitest";
import { newXcafDocument } from "./xcafDocument";

describe("newXcafDocument", () => {
  const run = (isNull: boolean): string[] => {
    const log: string[] = [], cleanup: Array<{ delete(): void }> = [];
    const oc = {
      TDocStd_Application: class { NewDocument(): void { log.push("new"); } Close(): void { log.push("close"); } delete(): void { log.push("application destroyed"); } },
      Handle_TDocStd_Application_2: class { delete(): void { log.push("application let go"); } },
      Handle_TDocStd_Document_1: class { IsNull(): boolean { return isNull; } delete(): void { log.push("document let go"); } },
      TCollection_ExtendedString_2: class {},
    };
    newXcafDocument(oc, cleanup);
    for (const c of cleanup.reverse()) c.delete();
    return log;
  };

  it("closes the document and never destroys the application, which the document still counts", () => {
    expect(run(false)).toEqual(["new", "close", "document let go", "application let go"]);
  });

  it("has nothing to close when no document was made", () => {
    expect(run(true)).toEqual(["new", "document let go", "application let go"]);
  });
});
