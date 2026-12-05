from typing import TYPE_CHECKING

from PIL import Image, ImageDraw, ImageFont

if TYPE_CHECKING:
    # Type-only import: a runtime import would be circular, since
    # __init__.py imports this module before Face is defined.
    from . import Face, ImageInput


def debug_draw(original_image: "ImageInput", faces: list["Face"]) -> Image.Image:
    img = Image.open(original_image).convert("RGB")
    draw = ImageDraw.Draw(img)

    for face in faces:
        x1, y1, _, _ = face.bbox
        draw.rectangle(face.bbox, outline="red", width=3)

        # load the font
        font = ImageFont.load_default(size=max(12, face.h // 8))
        label = f"{face.confidence:.2f}"

        # measure the text
        left, top, right, bottom = draw.textbbox((0, 0), label, font=font)
        tw, th = right - left, bottom - top
        pad = 4

        ty = y1 - th - 2 * pad if y1 - th - 2 * pad >= 0 else y1
        draw.rectangle((x1, ty, x1 + tw + 2 * pad, ty + th + 2 * pad), fill="red")
        draw.text((x1 + pad - left, ty + pad - top), label, fill="white", font=font)

    return img
