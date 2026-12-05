The website uses this same API, so anything it does, a script can do too. The base URL is {origin}/api. Call it from a server or a script: other websites cannot call it from a browser, because cross-origin requests are not allowed.

## Quick start

```
# 1. Upload a photo. You get a token and the faces that were found.
curl -F image=@photo.jpg {origin}/api/upload

# 2. Put Notch's head on face 0, and save the result.
curl -X POST {origin}/api/replace \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"heads": [{"face": 0, "username": "Notch"}]}' \
  -o out.jpg

# 3. Delete the photo now. Otherwise it is deleted 3 minutes after your last request.
curl -X POST {origin}/api/end \
  -H "Authorization: Bearer <token>"
```

## Endpoints

- `POST /upload` takes the photo as the multipart field `image` (png or jpg, up to 10 MB). It returns `token` and `faces`. Each face has `x`, `y`, `w`, `h`, `confidence`, `left_eye`, `right_eye`, and `head`: the square its Minecraft head will cover, hair included.
- `GET /image` returns the uploaded photo, upright, with its metadata removed.
- `GET /faces` returns the faces again.
- `GET /head/<username>` returns a player's 8x8 head as PNG.
- `POST /replace` takes `{"heads": [{"face": <index>, "username": "<name>"}]}` and returns the edited photo as JPEG, or PNG if the photo has transparency. Faces you leave out stay as they are.
- `POST /ping` keeps the session alive. A session with no requests for 3 minutes is deleted.
- `POST /end` deletes the session and the photo now.

Every endpoint except `/upload` needs the header `Authorization: Bearer <token>`.

## Rate limits

Limits are per IP address, per minute:

- `POST /upload`: 5
- `POST /replace`: 10
- `GET /head/<username>`: 30
- every other API request: 60
- loading the website: 30

Every API response has `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` headers. The reset is in seconds. Going over the limit returns `429` with a `Retry-After` header.

## Errors

Errors come back as `{"error": "<message>"}` with one of these statuses:

- `400`: the request is wrong, for example a file that is not an image or a face number that does not exist.
- `401`: the token is missing, or its session was deleted.
- `404`: there is no Minecraft player with that username.
- `413`: the file is over 10 MB.
- `429`: you went over a rate limit.
- `502`: Mojang could not be reached.
- `503`: the server is busy with other photos. Wait and try again: the response has a `Retry-After` header.
