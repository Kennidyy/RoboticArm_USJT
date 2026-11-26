declare module "ws" {
  import { EventEmitter } from "node:events";
  import type { IncomingMessage } from "node:http";
  import type { Duplex } from "node:stream";
  export class WebSocket extends EventEmitter { constructor(address: string); readyState: number; send(data: string): void; close(code?: number, reason?: string): void; on(event: "message", listener: (data: Buffer) => void): this; on(event: "close", listener: () => void): this; }
  export class WebSocketServer extends EventEmitter { constructor(options: { noServer: boolean }); handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, callback: (client: WebSocket) => void): void; close(): void; on(event: "connection", listener: (client: WebSocket) => void): this; }
}
