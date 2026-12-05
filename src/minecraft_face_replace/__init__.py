from collections.abc import Iterable
from dataclasses import dataclass
from typing import IO, Any, Self

from deepface import DeepFace

# re-exports
from .image import debug_draw
from .skin import SkinNotFound, fetch_head, head_box, paste_heads

__all__ = [
    "Face",
    "ImageInput",
    "MCFaceReplacer",
    "SkinNotFound",
    "debug_draw",
    "fetch_head",
    "head_box",
    "paste_heads",
]

ImageInput = str | IO[bytes]

@dataclass(frozen=True, slots=True)
class Face:
    x: int
    y: int
    w: int
    h: int
    left_eye: tuple[int, int] | None
    right_eye: tuple[int, int] | None
    confidence: float

    @classmethod
    def from_deepface(cls, result: dict[str, Any]) -> Self:
        area = result["facial_area"]
        return cls(
            x=area["x"],
            y=area["y"],
            w=area["w"],
            h=area["h"],
            left_eye=area.get("left_eye"),
            right_eye=area.get("right_eye"),
            confidence=result["confidence"],
        )

    @property
    def bbox(self) -> tuple[int, int, int, int]:
        return self.x, self.y, self.x + self.w, self.y + self.h

class MCFaceReplacer:
    def __init__(self, detector_backend: str = "retinaface"):
        self.detector_backend = detector_backend

    def find_faces(self, img: ImageInput) -> list[Face]:
        results = DeepFace.extract_faces(
            img_path=img,
            detector_backend=self.detector_backend,
            enforce_detection=False,
            align=False,
        )
        return [Face.from_deepface(r) for r in results if r["confidence"] > 0]

    def find_faces_many(self, imgs: Iterable[ImageInput]) -> list[list[Face]]:
        return [self.find_faces(img) for img in imgs]
