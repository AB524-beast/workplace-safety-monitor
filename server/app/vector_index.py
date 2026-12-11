import threading
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Embedding
from app.vision_embed import blob_to_vector


class VectorIndex:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._event_ids: list[int] = []
        self._matrix = np.empty((0, 512), dtype=np.float32)
        self._id_to_pos: dict[int, int] = {}

    def _rebuild_map_locked(self) -> None:
        self._id_to_pos = {eid: idx for idx, eid in enumerate(self._event_ids)}

    def load_from_db(self, db: Session) -> int:
        rows = db.execute(select(Embedding.event_id, Embedding.vector).order_by(Embedding.event_id.asc())).all()
        ids: list[int] = []
        vecs: list[np.ndarray] = []
        for event_id, raw_blob in rows:
            if raw_blob is None:
                continue
            ids.append(int(event_id))
            vecs.append(blob_to_vector(bytes(raw_blob)))

        with self._lock:
            self._event_ids = ids
            if vecs:
                self._matrix = np.vstack(vecs).astype(np.float32)
            else:
                self._matrix = np.empty((0, 512), dtype=np.float32)
            self._rebuild_map_locked()
            return len(self._event_ids)

    def upsert(self, event_id: int, vector: np.ndarray) -> None:
        vec = np.asarray(vector, dtype=np.float32).reshape(512)
        norm = np.linalg.norm(vec)
        if norm > 0:
            vec = vec / norm

        with self._lock:
            if event_id in self._id_to_pos:
                pos = self._id_to_pos[event_id]
                self._matrix[pos] = vec
                return
            self._event_ids.append(int(event_id))
            if self._matrix.size == 0:
                self._matrix = vec.reshape(1, 512)
            else:
                self._matrix = np.vstack([self._matrix, vec.reshape(1, 512)])
            self._id_to_pos[int(event_id)] = len(self._event_ids) - 1

    def remove(self, event_id: int) -> bool:
        with self._lock:
            pos = self._id_to_pos.get(int(event_id))
            if pos is None:
                return False
            self._matrix = np.delete(self._matrix, pos, axis=0)
            self._event_ids.pop(pos)
            self._rebuild_map_locked()
            return True

    def search(
        self,
        query_vector: np.ndarray,
        k: int = 10,
        exclude_event_id: int | None = None,
    ) -> list[tuple[int, float]]:
        if k <= 0:
            return []
        q = np.asarray(query_vector, dtype=np.float32).reshape(512)
        q_norm = np.linalg.norm(q)
        if q_norm > 0:
            q = q / q_norm

        with self._lock:
            if self._matrix.shape[0] == 0:
                return []
            scores = self._matrix @ q
            ranked_indices = np.argsort(-scores)
            results: list[tuple[int, float]] = []
            for idx in ranked_indices:
                eid = self._event_ids[int(idx)]
                if exclude_event_id is not None and eid == exclude_event_id:
                    continue
                results.append((eid, float(scores[int(idx)])))
                if len(results) >= k:
                    break
            return results

    def __len__(self) -> int:
        with self._lock:
            return len(self._event_ids)


vector_index = VectorIndex()
