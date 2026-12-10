"use client";

import { documentId, endAt, limit, onSnapshot, orderBy, query, startAfter, type DocumentData, type Query, type QueryDocumentSnapshot } from "firebase/firestore";
import { createConfirmedPageReceiver, subscribePagedData } from "@/lib/paged-subscription";

export function subscribePagedCollection(
  source: Query<DocumentData>,
  next: (snapshot: { docs: QueryDocumentSnapshot<DocumentData>[]; empty: boolean; size: number }) => void,
  error: (error: Error & { code?: string }) => void,
) {
  const controller = subscribePagedData<QueryDocumentSnapshot<DocumentData>>({
    pageSize: 100,
    autoLoad: true,
    subscribePage(after, size, onNext, onError, until) {
      const constraints = [orderBy(documentId()), ...(after ? [startAfter(after)] : []), ...(until ? [endAt(until)] : []), limit(size)];
      const receive = createConfirmedPageReceiver(onNext);
      return onSnapshot(query(source, ...constraints), { includeMetadataChanges: true }, (snapshot) => {
        // A partial local cache is not evidence that the last page is complete.
        receive(snapshot.docs, snapshot.metadata.fromCache);
      }, onError);
    },
    next(docs) { next({ docs, size: docs.length, empty: docs.length === 0 }); },
    error,
  });
  return controller.stop;
}
