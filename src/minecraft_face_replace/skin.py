"""Minecraft heads from player skins, pasted over detected faces.

NameMC has no public API, so skins come from Mojang's API: the same
skins NameMC shows.
"""

import base64
import io
import json
import re
import urllib.error
import urllib.request
from typing import TYPE_CHECKING

from PIL import Image

if TYPE_CHECKING:
    from . import Face

USERNAME = re.compile(r"^[A-Za-z0-9_]{3,16}$")

# Where the head's front sits in the skin texture (same in 64x64 and 64x32 skins).
FACE_BOX = (8, 8, 16, 16)
HAT_BOX = (40, 8, 48, 16)  # second layer: hats, hair, glasses


class SkinNotFound(Exception):
    pass


def _get_json(url: str) -> dict | None:
    try:
        with urllib.request.urlopen(url, timeout=10) as res:
            if res.status == 204:  # older Mojang reply for unknown names
                return None
            return json.load(res)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def fetch_head(username: str) -> Image.Image:
    """The 8x8 front of a player's head, hat layer included."""
    if not USERNAME.match(username):
        raise SkinNotFound(f"'{username}' is not a valid Minecraft username")

    profile = _get_json(f"https://api.mojang.com/users/profiles/minecraft/{username}")
    if profile is None:
        raise SkinNotFound(f"no Minecraft player called '{username}'")

    session = _get_json(
        f"https://sessionserver.mojang.com/session/minecraft/profile/{profile['id']}"
    )
    textures = next(
        p["value"] for p in session["properties"] if p["name"] == "textures"
    )
    skin = json.loads(base64.b64decode(textures))["textures"].get("SKIN")
    if skin is None:
        raise SkinNotFound(f"'{username}' has no custom skin")

    with urllib.request.urlopen(skin["url"], timeout=10) as res:
        texture = Image.open(io.BytesIO(res.read())).convert("RGBA")

    head = texture.crop(FACE_BOX)
    hat = texture.crop(HAT_BOX)

    # Old 64x32 skins often fill the hat area with solid colour. Minecraft
    # ignores a fully opaque hat on those skins, so do the same.
    legacy = texture.height == 32
    if not (legacy and hat.getchannel("A").getextrema()[0] == 255):
        head.alpha_composite(hat)
    return head


HEAD_SCALE = 1.45  # a whole head, hair included, is bigger than the detected face
EYE_LINE = 0.58  # eyes sit a bit below halfway down a head, hair included


def head_box(face: "Face") -> tuple[int, int, int]:
    """The square (x, y, size) a head covers: the whole head, hair included.

    Detected boxes run from the forehead to the chin, so the square is
    scaled up, then lined up on the eyes when the detector found them.
    """
    size = round(max(face.w, face.h) * HEAD_SCALE)
    x = face.x + face.w // 2 - size // 2
    if face.left_eye and face.right_eye:
        eye_y = (face.left_eye[1] + face.right_eye[1]) // 2
        y = eye_y - round(size * EYE_LINE)
    else:
        y = face.y + face.h - size  # bottom of the head at the chin
    return x, y, size


def paste_heads(image: Image.Image, faces: list["Face"], head: Image.Image) -> Image.Image:
    """Cover each head, hair included, with a pixel-sharp copy of ``head``."""
    image = image.convert("RGBA")
    for face in faces:
        x, y, size = head_box(face)
        scaled = head.resize((size, size), Image.Resampling.NEAREST)
        image.alpha_composite(scaled, (max(x, 0), max(y, 0)), (max(-x, 0), max(-y, 0)))
    return image.convert("RGB")
