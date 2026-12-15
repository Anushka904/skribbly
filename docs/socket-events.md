# Socket event contract

## Client to server

| Event | Payload | Purpose |
| --- | --- | --- |
| ping | PingRequest | Verify the real-time connection and measure round-trip time |

## Server to client

| Event | Payload | Purpose |
| --- | --- | --- |
| pong | PongResponse | Echo the nonce and client timestamp with server time |
| server:error | ErrorPayload | Report a validated socket request error |

The event maps and payload schemas live in packages/contracts. Both the web client and server import those shared definitions.
