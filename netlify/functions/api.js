// Single Netlify Function that serves every /api/* route.
// Room state lives in Netlify Blobs (a simple key/value store included with every Netlify site).

import { getStore } from "@netlify/blobs";
import { handle } from "./lib/handler.js";

export default async (req) => {
  // "strong" consistency means a write is visible to the very next read, which polling needs.
  const store = getStore({ name: "codenames-rooms", consistency: "strong" });
  return handle(req, store);
};

export const config = { path: "/api/*" };
