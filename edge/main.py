import argparse
import logging
import os
from pathlib import Path
import time
import cv2

from edge.detector import SafetyDetector, encode_jpeg_under_limit
from edge.sender import EventSender

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("edge-node")


def _parse_source(raw_source: str) -> int | str:
    if raw_source.isdigit():
        return int(raw_source)
    return raw_source


def run_edge(
    server_url: str,
    device_key: str,
    camera_source: str,
    config_path: str,
    cooldown_seconds: float | None = None,
    queue_max: int = 100,
    max_frames: int | None = None,
) -> None:
    detector = SafetyDetector(config_path)
    if cooldown_seconds is not None:
        detector.cooldown_seconds = cooldown_seconds

    sender = EventSender(
        server_url=server_url,
        device_key=device_key,
        max_queue=queue_max,
    )

    source = _parse_source(camera_source)
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        sender.close()
        raise RuntimeError(f"Unable to open camera or video source: {camera_source}")

    frame_count = 0
    window_start = time.monotonic()
    window_frames = 0
    inference_samples: list[float] = []
    send_latencies: list[float] = []

    try:
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break

            frame_count += 1
            window_frames += 1

            alerts, inf_ms = detector.process_frame(frame)
            inference_samples.append(inf_ms)

            for alert in alerts:
                try:
                    jpeg_bytes = encode_jpeg_under_limit(alert.crop_bgr)
                    sender.enqueue(
                        event_type=alert.event_type,
                        confidence=alert.confidence,
                        bbox=alert.bbox,
                        jpeg_bytes=jpeg_bytes,
                    )
                except ValueError as exc:
                    logger.warning("Skipping alert crop encode error: %s", exc)

            flushed_ms = sender.flush()
            send_latencies.extend(flushed_ms)

            elapsed = time.monotonic() - window_start
            if elapsed >= 5.0 or (max_frames is not None and frame_count >= max_frames):
                fps = window_frames / max(elapsed, 1e-6)
                avg_inf = sum(inference_samples) / max(len(inference_samples), 1)
                avg_send = (
                    sum(send_latencies) / len(send_latencies)
                    if send_latencies
                    else 0.0
                )
                logger.info(
                    "metrics fps=%.2f avg_inference_ms=%.2f avg_send_latency_ms=%.2f queued=%d total_frames=%d",
                    fps,
                    avg_inf,
                    avg_send,
                    sender.queue_size,
                    frame_count,
                )
                window_start = time.monotonic()
                window_frames = 0
                inference_samples.clear()
                send_latencies.clear()

            if max_frames is not None and frame_count >= max_frames:
                break
    finally:
        cap.release()
        sender.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Edge node for Secure Workplace Safety Monitor")
    parser.add_argument("--server-url", default=os.getenv("EDGE_SERVER_URL", "http://127.0.0.1:8000"))
    parser.add_argument("--device-key", default=os.getenv("EDGE_DEVICE_KEY", ""))
    parser.add_argument("--source", default=os.getenv("EDGE_CAMERA_SOURCE", "0"))
    parser.add_argument(
        "--config",
        default=str(Path(__file__).resolve().parent / "config.json"),
    )
    parser.add_argument("--cooldown", type=float, default=None)
    parser.add_argument("--queue-max", type=int, default=int(os.getenv("EDGE_QUEUE_MAX", "100")))
    parser.add_argument("--max-frames", type=int, default=None)
    args = parser.parse_args()

    if not args.device_key:
        raise SystemExit("EDGE_DEVICE_KEY or --device-key is required")

    run_edge(
        server_url=args.server_url,
        device_key=args.device_key,
        camera_source=args.source,
        config_path=args.config,
        cooldown_seconds=args.cooldown,
        queue_max=args.queue_max,
        max_frames=args.max_frames,
    )


if __name__ == "__main__":
    main()
