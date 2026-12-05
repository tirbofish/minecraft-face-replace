"""The API. Photos only ever live in memory, and only while the page is open.

See db.py for when sessions are deleted, and policies/PRIVACY_POLICY.md.
"""

import io
import logging
import os
import threading
from dataclasses import asdict

from flask import Flask, Request, jsonify, request, send_file
from PIL import Image, ImageOps, UnidentifiedImageError

import minecraft_face_replace
from minecraft_face_replace import Face
import db


class MemoryRequest(Request):
    def _get_file_stream(self, total_content_length, content_type, filename=None, content_length=None):
        # Werkzeug spools uploads over 500 KB to a temporary file on disk.
        # Keep them in memory instead, so a photo never touches the disk.
        return io.BytesIO()


app = Flask(__name__)
app.request_class = MemoryRequest
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB uploads max

# No access logs: they would record IP addresses and Minecraft usernames.
logging.getLogger("werkzeug").setLevel(logging.ERROR)

redactor = minecraft_face_replace.MCFaceReplacer()

# Face detection is the heavy part. On one small server, run at most
# MAX_DETECTIONS at a time; extra uploads wait up to DETECTION_WAIT seconds,
# then get 503 busy. Per-IP rate limits alone cannot stop many IPs at once.
MAX_DETECTIONS = int(os.environ.get("MAX_DETECTIONS", "2"))
DETECTION_WAIT = float(os.environ.get("DETECTION_WAIT", "20"))
detection_slots = threading.BoundedSemaphore(MAX_DETECTIONS)
database = db.AmnesiacDatabase()


def get_token() -> str:
    # Clients send: Authorization: Bearer <token>
    return request.headers.get("Authorization", "").removeprefix("Bearer ").strip()


def get_session() -> db.Session | None:
    return database.get(get_token())


EXPIRED = {"error": "invalid or expired token"}


@app.post("/upload")
def upload_image():
    # args:
    # - image to upload (multipart form field "image")
    #
    # returns:
    # - token to remember the id of the image
    file = request.files.get("image")
    if file is None:
        return jsonify(error="send the image as form field 'image'"), 400

    try:
        png = process(file.stream)
    except (UnidentifiedImageError, Image.DecompressionBombError):
        return jsonify(error="not an image, or too large"), 400

    if not detection_slots.acquire(timeout=DETECTION_WAIT):
        res = jsonify(error="the server is busy, try again in a minute")
        res.headers["Retry-After"] = "30"
        return res, 503
    try:
        faces = redactor.find_faces(io.BytesIO(png))
    finally:
        detection_slots.release()
    token = database.create(png, faces)
    return jsonify(token=token, faces=[face_json(f) for f in faces]), 201


@app.get("/image")
def get_image():
    session = get_session()
    if session is None:
        return jsonify(EXPIRED), 401
    return send_off(Image.open(io.BytesIO(session.image)))


@app.get("/faces")
def get_faces():
    session = get_session()
    if session is None:
        return jsonify(EXPIRED), 401
    return jsonify(faces=[face_json(f) for f in session.faces])


@app.get("/head/<username>")
def get_head(username: str):
    # The 8x8 front of a player's head, for previews. Scale it with
    # image-rendering: pixelated to keep it sharp.
    session = get_session()
    if session is None:
        return jsonify(EXPIRED), 401
    try:
        return send_off(head_png(session, username))
    except minecraft_face_replace.SkinNotFound as e:
        return jsonify(error=str(e)), 404
    except OSError:  # network errors and Mojang outages
        return jsonify(error="could not reach Mojang, try again"), 502


@app.post("/replace")
def replace_faces():
    # args:
    # - JSON body {"heads": [{"face": <index from /faces>, "username": "<minecraft username>"}]}
    #   Faces not listed stay as they are.
    #
    # returns:
    # - the edited photo as JPEG. It is sent back, never kept.
    session = get_session()
    if session is None:
        return jsonify(EXPIRED), 401

    heads = (request.get_json(silent=True) or {}).get("heads", [])
    if not isinstance(heads, list) or not heads:
        return jsonify(error="pick at least one face"), 400

    picked: list[tuple[Face, Image.Image]] = []
    for entry in heads:
        if not isinstance(entry, dict):
            return jsonify(error="each head needs 'face' and 'username'"), 400
        index, username = entry.get("face"), str(entry.get("username", ""))
        if not isinstance(index, int) or not 0 <= index < len(session.faces):
            return jsonify(error=f"no face number {index}"), 400
        try:
            head = Image.open(io.BytesIO(head_png(session, username)))
        except minecraft_face_replace.SkinNotFound as e:
            return jsonify(error=str(e)), 404
        except OSError:
            return jsonify(error="could not reach Mojang, try again"), 502
        picked.append((session.faces[index], head))

    image = overlay_face(Image.open(io.BytesIO(session.image)), picked)
    return send_off(image)


@app.post("/ping")
def ping():
    # Heartbeat: the page sends this while open. Sessions without one
    # for a few minutes are deleted.
    if get_session() is None:
        return jsonify(EXPIRED), 401
    return "", 204


@app.post("/end")
def end():
    # Sent when the page closes. navigator.sendBeacon cannot set headers,
    # so the token may also come as the plain-text body.
    database.end(get_token() or request.get_data(as_text=True).strip())
    return "", 204


def process(stream) -> bytes:
    """Decode an upload into PNG bytes: upright by EXIF, EXIF itself dropped."""
    image = ImageOps.exif_transpose(Image.open(stream))
    if image.mode not in ("RGB", "RGBA", "L"):
        image = image.convert("RGB")
    buf = io.BytesIO()
    image.save(buf, format="PNG")  # PNG re-encode drops EXIF (GPS location etc)
    return buf.getvalue()


def face_json(face: Face) -> dict:
    """A face for the API, with the square its head will cover."""
    x, y, size = minecraft_face_replace.head_box(face)
    return {**asdict(face), "head": {"x": x, "y": y, "size": size}}


def head_png(session: db.Session, username: str) -> bytes:
    """A player's head as PNG, cached in the session so it dies with it."""
    key = username.lower()  # Minecraft usernames ignore case
    if key not in session.heads:
        buf = io.BytesIO()
        minecraft_face_replace.fetch_head(username).save(buf, format="PNG")
        session.heads[key] = buf.getvalue()
    return session.heads[key]


def overlay_face(image: Image.Image, picked: list[tuple[Face, Image.Image]]) -> Image.Image:
    """Cover each picked face with its player's Minecraft head."""
    for face, head in picked:
        image = minecraft_face_replace.paste_heads(image, [face], head)
    return image


def send_off(image: bytes | Image.Image):
    """Send a PNG as is, or compress a photo first.

    Photos go out as JPEG: about 5x smaller than PNG and much faster to
    encode. 4:4:4 chroma (subsampling=0) keeps the edges of the pixel-art
    heads sharp. Photos with transparency stay PNG, since JPEG has none.
    """
    if isinstance(image, bytes):
        data, mimetype = image, "image/png"
    else:
        buf = io.BytesIO()
        if image.mode in ("RGBA", "LA", "P"):
            image.save(buf, format="PNG")
            mimetype = "image/png"
        else:
            image.save(buf, format="JPEG", quality=90, subsampling=0, optimize=True)
            mimetype = "image/jpeg"
        data = buf.getvalue()

    # no-store: browsers and proxies must not cache photos either.
    res = send_file(io.BytesIO(data), mimetype=mimetype)
    res.headers["Cache-Control"] = "no-store"
    return res


# def main():
#     redactor = minecraft_face_replace.MCFaceReplacer()

#     with open("test.jpg", 'rb') as f:
#         faces = redactor.find_faces(f)

#         minecraft_face_replace.debug_draw(f, faces).save("output.png")


if __name__ == '__main__':
    print("API running at http://127.0.0.1:5000 (request logging is off)")
    app.run()
    # main()
