from dataclasses import dataclass
import json
from pathlib import Path
import time
from typing import Any
import cv2
import numpy as np
from ultralytics import YOLO


@dataclass
class ZoneRule:
    name: str
    event_type: str
    polygon: np.ndarray


@dataclass
class DetectedAlert:
    event_type: str
    confidence: float
    bbox: dict[str, int]
    crop_bgr: np.ndarray
    zone_name: str | None = None


class SafetyDetector:
    def __init__(self, config_path: str | Path) -> None:
        cfg = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
        self.model = YOLO(cfg.get("model_path", "yolov8n.pt"))
        self.person_conf = float(cfg.get("person_confidence", 0.45))
        self.helmet_conf = float(cfg.get("helmet_confidence", 0.45))
        self.cooldown_seconds = float(cfg.get("cooldown_seconds", 10.0))
        self._last_emitted: dict[str, float] = {}
        self._zones: list[ZoneRule] = []
        for z in cfg.get("zones", []):
            pts = np.array(z["polygon"], dtype=np.float32)
            if pts.ndim == 2 and pts.shape[0] >= 3 and pts.shape[1] == 2:
                self._zones.append(
                    ZoneRule(
                        name=str(z.get("name", "zone")),
                        event_type=str(z.get("event_type", "zone_intrusion")),
                        polygon=pts,
                    )
                )

        names = self.model.names if isinstance(self.model.names, dict) else {}
        self._person_cls_ids = {
            int(k) for k, v in names.items() if str(v).lower() in {"person"}
        }
        self._no_helmet_cls_ids = {
            int(k)
            for k, v in names.items()
            if str(v).lower() in {"no_helmet", "no-helmet", "head", "without_helmet"}
        }
        self._helmet_cls_ids = {
            int(k)
            for k, v in names.items()
            if str(v).lower() in {"helmet", "hard_hat", "hardhat", "with_helmet"}
        }

    @staticmethod
    def _point_in_or_on_polygon(px: float, py: float, polygon: np.ndarray) -> bool:
        # pointPolygonTest returns > 0 inside, == 0 on boundary, < 0 outside
        return cv2.pointPolygonTest(polygon, (float(px), float(py)), measureDist=False) >= 0.0

    def _cooldown_ready(self, event_type: str, now_monotonic: float) -> bool:
        last = self._last_emitted.get(event_type)
        if last is None or (now_monotonic - last) >= self.cooldown_seconds:
            self._last_emitted[event_type] = now_monotonic
            return True
        return False

    @staticmethod
    def _extract_crop(frame: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> np.ndarray:
        h, w = frame.shape[:2]
        pad_x = max(4, int(0.08 * (x2 - x1)))
        pad_y = max(4, int(0.08 * (y2 - y1)))
        cx1 = max(0, x1 - pad_x)
        cy1 = max(0, y1 - pad_y)
        cx2 = min(w, x2 + pad_x)
        cy2 = min(h, y2 + pad_y)
        crop = frame[cy1:cy2, cx1:cx2]
        return crop if crop.size > 0 else frame

    def process_frame(self, frame: np.ndarray) -> tuple[list[DetectedAlert], float]:
        t0 = time.perf_counter()
        results = self.model(frame, verbose=False)
        inference_ms = (time.perf_counter() - t0) * 1000.0

        persons: list[tuple[int, int, int, int, float]] = []
        explicit_no_helmets: list[tuple[int, int, int, int, float]] = []
        helmets: list[tuple[int, int, int, int, float]] = []

        for res in results:
            boxes = res.boxes
            if boxes is None:
                continue
            xyxy = boxes.xyxy.cpu().numpy()
            confs = boxes.conf.cpu().numpy()
            clss = boxes.cls.cpu().numpy().astype(int)
            for box, conf, cls_id in zip(xyxy, confs, clss):
                x1, y1, x2, y2 = [int(round(v)) for v in box]
                c = float(conf)
                if cls_id in self._person_cls_ids and c >= self.person_conf:
                    persons.append((x1, y1, x2, y2, c))
                elif cls_id in self._no_helmet_cls_ids and c >= self.helmet_conf:
                    explicit_no_helmets.append((x1, y1, x2, y2, c))
                elif cls_id in self._helmet_cls_ids and c >= self.helmet_conf:
                    helmets.append((x1, y1, x2, y2, c))

        now_mono = time.monotonic()
        alerts: list[DetectedAlert] = []

        for x1, y1, x2, y2, p_conf in persons:
            cx = 0.5 * (x1 + x2)
            cy = 0.5 * (y1 + y2)
            bbox_dict = {"x1": x1, "y1": y1, "x2": x2, "y2": y2}

            for zone in self._zones:
                if self._point_in_or_on_polygon(cx, cy, zone.polygon):
                    if self._cooldown_ready(zone.event_type, now_mono):
                        alerts.append(
                            DetectedAlert(
                                event_type=zone.event_type,  # type: ignore[arg-type]
                                confidence=p_conf,
                                bbox=bbox_dict,
                                crop_bgr=self._extract_crop(frame, x1, y1, x2, y2),
                                zone_name=zone.name,
                            )
                        )

            if self._no_helmet_cls_ids:
                for hx1, hy1, hx2, hy2, h_conf in explicit_no_helmets:
                    hcx = 0.5 * (hx1 + hx2)
                    hcy = 0.5 * (hy1 + hy2)
                    if x1 <= hcx <= x2 and y1 <= hcy <= y2:
                        if self._cooldown_ready("no_helmet", now_mono):
                            alerts.append(
                                DetectedAlert(
                                    event_type="no_helmet",
                                    confidence=h_conf,
                                    bbox={"x1": hx1, "y1": hy1, "x2": hx2, "y2": hy2},
                                    crop_bgr=self._extract_crop(frame, x1, y1, x2, y2),
                                )
                            )
                        break
            elif self._helmet_cls_ids:
                head_y2 = y1 + int(0.35 * max(1, y2 - y1))
                has_helmet = any(
                    (x1 <= 0.5 * (hx1 + hx2) <= x2) and (y1 <= 0.5 * (hy1 + hy2) <= head_y2)
                    for hx1, hy1, hx2, hy2, _ in helmets
                )
                if not has_helmet and self._cooldown_ready("no_helmet", now_mono):
                    alerts.append(
                        DetectedAlert(
                            event_type="no_helmet",
                            confidence=p_conf,
                            bbox=bbox_dict,
                            crop_bgr=self._extract_crop(frame, x1, y1, x2, y2),
                        )
                    )

        return alerts, inference_ms


def encode_jpeg_under_limit(crop_bgr: np.ndarray, max_bytes: int = 102400) -> bytes:
    if crop_bgr is None or crop_bgr.size == 0:
        raise ValueError("Empty crop image")
    current = crop_bgr
    for scale in (1.0, 0.75, 0.5, 0.35):
        if scale < 1.0:
            h, w = current.shape[:2]
            nw = max(32, int(w * scale))
            nh = max(32, int(h * scale))
            resized = cv2.resize(current, (nw, nh), interpolation=cv2.INTER_AREA)
        else:
            resized = current
        for quality in (85, 70, 55, 40, 25):
            ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
            if not ok:
                continue
            raw = buf.tobytes()
            if len(raw) <= max_bytes:
                return raw
    raise ValueError(f"Unable to compress JPEG crop under {max_bytes} bytes")

