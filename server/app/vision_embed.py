from io import BytesIO
import threading
import numpy as np
import open_clip
from PIL import Image
import torch

from app.config import settings


class ClipEmbedder:
    def __init__(self, model_name: str | None = None, pretrained: str | None = None) -> None:
        self.model_name = model_name or settings.clip_model
        self.pretrained = pretrained or settings.clip_pretrained
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self._lock = threading.Lock()
        self._model = None
        self._preprocess = None
        self._tokenizer = None

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        with self._lock:
            if self._model is None:
                model, _, preprocess = open_clip.create_model_and_transforms(
                    self.model_name,
                    pretrained=self.pretrained,
                    device=self.device,
                )
                model.eval()
                self._model = model
                self._preprocess = preprocess
                self._tokenizer = open_clip.get_tokenizer(self.model_name)

    @staticmethod
    def _normalize_to_float32(tensor: torch.Tensor) -> np.ndarray:
        tensor = tensor.float()
        norm = tensor.norm(dim=-1, keepdim=True).clamp_min(1e-12)
        normalized = (tensor / norm).squeeze(0).detach().cpu().numpy().astype(np.float32)
        if normalized.shape != (512,):
            raise ValueError(f"Expected 512-d embedding, got shape {normalized.shape}")
        return normalized

    def embed_image_bytes(self, image_bytes: bytes) -> np.ndarray:
        self._ensure_loaded()
        with Image.open(BytesIO(image_bytes)) as img:
            rgb_image = img.convert("RGB")
        image_input = self._preprocess(rgb_image).unsqueeze(0).to(self.device)
        with self._lock, torch.no_grad():
            features = self._model.encode_image(image_input)
        return self._normalize_to_float32(features)

    def embed_text(self, text: str) -> np.ndarray:
        self._ensure_loaded()
        tokens = self._tokenizer([text]).to(self.device)
        with self._lock, torch.no_grad():
            features = self._model.encode_text(tokens)
        return self._normalize_to_float32(features)


def vector_to_blob(vec: np.ndarray) -> bytes:
    arr = np.asarray(vec, dtype=np.float32).reshape(512)
    blob = arr.tobytes()
    if len(blob) != 2048:
        raise ValueError(f"Expected 2048-byte embedding BLOB, got {len(blob)} bytes")
    return blob


def blob_to_vector(blob: bytes) -> np.ndarray:
    if len(blob) != 2048:
        raise ValueError(f"Expected 2048-byte embedding BLOB, got {len(blob)} bytes")
    arr = np.frombuffer(blob, dtype=np.float32).copy()
    norm = np.linalg.norm(arr)
    if norm > 0:
        arr = arr / norm
    return arr.astype(np.float32)


embedder = ClipEmbedder()
