"""In-memory sessions. Nothing here ever touches the disk.

A session holds one uploaded photo, its detected faces and the Minecraft
heads fetched for it, and nothing else. It is deleted when:

- the browser ends it (closing or leaving the page sends /end), or
- the browser stops sending heartbeats for ``idle_timeout`` seconds
  (crash, lost connection, killed tab).

Restarting the server also forgets every session, since nothing is saved.
"""

import hashlib
import secrets
import threading
import time
from dataclasses import dataclass, field

from minecraft_face_replace import Face


@dataclass
class Session:
    image: bytes  # the photo as PNG, EXIF stripped
    faces: list[Face]
    heads: dict[str, bytes] = field(default_factory=dict)  # username -> head PNG
    last_seen: float = field(default_factory=time.monotonic)


class AmnesiacDatabase:
    def __init__(self, idle_timeout: float = 180):
        self.idle_timeout = idle_timeout
        self._sessions: dict[str, Session] = {}  # keyed by token hash
        self._lock = threading.Lock()  # Flask serves requests on several threads

        threading.Thread(target=self._reaper, daemon=True).start()

    def create(self, image: bytes, faces: list[Face]) -> str:
        """Start a session and return its token.

        Only a hash of the token is kept, so the session table alone
        cannot be used to reach a session.
        """
        token = secrets.token_urlsafe(32)
        with self._lock:
            self._sessions[_hash(token)] = Session(image, faces)
        return token

    def get(self, token: str) -> Session | None:
        """The live session for ``token``, marked as still in use."""
        with self._lock:
            session = self._sessions.get(_hash(token))
            if session is None:
                return None
            if self._expired(session):
                del self._sessions[_hash(token)]
                return None
            session.last_seen = time.monotonic()
            return session

    def end(self, token: str) -> bool:
        """Delete a session now. Returns False if it did not exist."""
        with self._lock:
            return self._sessions.pop(_hash(token), None) is not None

    def purge_expired(self) -> int:
        """Delete every idle session. Returns how many."""
        with self._lock:
            expired = [k for k, s in self._sessions.items() if self._expired(s)]
            for key in expired:
                del self._sessions[key]
        return len(expired)

    def _expired(self, session: Session) -> bool:
        return time.monotonic() - session.last_seen > self.idle_timeout

    def _reaper(self) -> None:
        # Sweep often enough that an idle session never outlives its
        # timeout by more than a few seconds.
        while True:
            time.sleep(min(15, self.idle_timeout / 4))
            self.purge_expired()


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
