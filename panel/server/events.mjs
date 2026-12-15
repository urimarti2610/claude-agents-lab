// Server-sent events: what every open page hears.

// Server-sent events
export const clients = new Set();
export function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}
