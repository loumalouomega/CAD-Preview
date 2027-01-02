/**
 * An empty XCAF document for a reader or writer that keeps names, colours and
 * layers.
 *
 * The document counts references to its application, and the application lists
 * its documents. `app.delete()` destroys it whatever that count says, and the
 * document then destroys it again: the heap is damaged, and a later call
 * crashes the kernel or writes a wrong number. So the application is only held
 * through a handle, and the document is closed before both are let go.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function newXcafDocument(oc: any, cleanup: Array<{ delete(): void }>): any {
  const app = new oc.TDocStd_Application(), held = new oc.Handle_TDocStd_Application_2(app), document = new oc.Handle_TDocStd_Document_1();
  cleanup.push({
    delete: () => {
      if (!document.IsNull()) app.Close(document);
      document.delete();
      held.delete();
    },
  });
  app.NewDocument(new oc.TCollection_ExtendedString_2("XmlXCAF", true), document);
  return document;
}
