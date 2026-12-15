# Socket event contract

All event maps, DTOs and request schemas are defined in packages/contracts. The web client and server import the same declarations.

## Client to server

| Event | Payload | Purpose |
| --- | --- | --- |
| ping | PingRequest | Verify the connection |
| room:create | CreateRoomRequest | Create a private waiting room |
| room:join | JoinRoomRequest | Join a room by code |
| room:leave | none | Voluntarily leave the current room |
| room:ready:set | ReadyRequest | Set the calling player's ready state |
| room:settings:update | UpdateRoomSettingsRequest | Merge and validate host settings |
| room:player:kick | KickPlayerRequest | Host removes a member |

Room action events use acknowledgements carrying a RoomActionResult. Success responses include a safe RoomSnapshot; room create/join also issue a player ID for local UI state and an opaque session token for server-side session recovery.

## Server to client

| Event | Payload | Purpose |
| --- | --- | --- |
| pong | PongResponse | Respond to ping |
| server:error | ErrorPayload | Report malformed foundation requests |
| room:snapshot | RoomSnapshot | Authoritative public lobby view |
| room:player:joined | RoomPlayerEvent | Notify current members of a new member |
| room:player:left | RoomPlayerEvent | Notify remaining members |
| room:player:ready | RoomReadyEvent | Announce readiness change |
| room:settings:updated | RoomSettings | Announce settings change |
| room:host:changed | RoomHostChangedEvent | Announce ownership transfer |
| room:error | ErrorPayload | Report room-specific error or kick |
| room:closed | RoomClosedEvent | Notify room closure |
| room:session:expired | RoomSessionExpiredEvent | Ask an expired client to rejoin |
| presence:update | PresenceUpdateEvent | Announce connected/disconnected status |

The server uses the authenticated socket-to-player mapping for all room permissions. Socket IDs and session tokens are never sent in a room snapshot.
