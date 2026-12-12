from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import time
import httpx


@dataclass
class QueuedEvent:
    event_type: str
    confidence: float
    bbox: dict[str, int]
    jpeg_bytes: bytes
    event_time_iso: str


class EventSender:
    def __init__(
        self,
        server_url: str,
        device_key: str,
        max_queue: int = 100,
        timeout_seconds: float = 5.0,
    ) -> None:
        self.server_url = server_url.rstrip("/")
        self.device_key = device_key
        self._queue: deque[QueuedEvent] = deque(maxlen=max_queue)
        self._timeout = timeout_seconds
        self._backoff_seconds = 1.0
        self._next_retry_mono = 0.0
        self._client = httpx.Client(timeout=self._timeout)

    @property
    def queue_size(self) -> int:
        return len(self._queue)

    def enqueue(
        self,
        event_type: str,
        confidence: float,
        bbox: dict[str, int],
        jpeg_bytes: bytes,
        event_time: datetime | None = None,
    ) -> None:
        ts = event_time or datetime.now(timezone.utc)
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        self._queue.append(
            QueuedEvent(
                event_type=event_type,
                confidence=confidence,
                bbox=bbox,
                jpeg_bytes=jpeg_bytes,
                event_time_iso=ts.isoformat(),
            )
        )

    def _post_one(self, item: QueuedEvent) -> tuple[bool, float]:
        t0 = time.perf_counter()
        metadata = json.dumps(
            {
                "event_type": item.event_type,
                "confidence": item.confidence,
                "bbox": item.bbox,
                "event_time": item.event_time_iso,
            }
        )
        try:
            resp = self._client.post(
                f"{self.server_url}/api/events",
                headers={"X-Device-Key": self.device_key},
                data={"metadata": metadata},
                files={"image": ("crop.jpg", item.jpeg_bytes, "image/jpeg")},
            )
            latency_ms = (time.perf_counter() - t0) * 1000.0
            if resp.status_code in (200, 201):
                return True, latency_ms
            if resp.status_code in (400, 401, 403, 413, 422):
                # Non-transient client rejection; drop so it cannot block valid queued alerts
                return True, latency_ms
            return False, latency_ms
        except httpx.HTTPError:
            latency_ms = (time.perf_counter() - t0) * 1000.0
            return False, latency_ms

    def flush(self) -> list[float]:
        latencies_ms: list[float] = []
        now_mono = time.monotonic()
        if not self._queue or now_mono < self._next_retry_mono:
            return latencies_ms

        while self._queue:
            front = self._queue[0]
            delivered, lat_ms = self._post_one(front)
            latencies_ms.append(lat_ms)
            if delivered:
                self._queue.popleft()
                self._backoff_seconds = 1.0
                self._next_retry_mono = 0.0
            else:
                self._next_retry_mono = time.monotonic() + self._backoff_seconds
                self._backoff_seconds = min(self._backoff_seconds * 2.0, 30.0)
                break

        return latencies_ms

    def close(self) -> None:
        self._client.close()
