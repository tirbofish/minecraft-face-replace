mc face is open source, so every claim here can be checked against the code at github.com/tirbofish/minecraft-face-replace.

## Your photo

- Your photo is kept only in the server's memory. It is never written to disk or to a database.
- It is deleted when you close or leave the page, or when you upload another photo. If your connection drops, it is deleted within 3 minutes. Restarting the server deletes it too.
- The edited photo is sent back to you and is not kept.
- Location and other metadata (EXIF) are removed from your photo as soon as it arrives.

## Your token

- Uploading a photo creates a random token that links your browser to it. The server keeps only a hash of the token, and deletes it together with your photo.

## Minecraft usernames

- To get a skin, the username you type is sent to Mojang's public API (api.mojang.com, sessionserver.mojang.com and textures.minecraft.net). Mojang's own privacy policy covers those requests.
- Fetched heads are kept with your photo and deleted with it.

## What is not collected

- There are no accounts, cookies, analytics or trackers.
- When something goes wrong, the page shows a cat picture for the error from http.cat. Loading it sends your IP address to http.cat, as loading any image does. The page does not tell http.cat which page you were on.
- The server keeps no request logs, so no IP addresses or usernames are recorded.
- To enforce rate limits, the server counts your requests for one minute. It counts by a scrambled (salted and hashed) form of your IP address, kept only in memory, and drops each count when its minute ends. The raw address is never kept.
- Whoever hosts this site, and your own network, may keep their own logs. This app cannot control those.
